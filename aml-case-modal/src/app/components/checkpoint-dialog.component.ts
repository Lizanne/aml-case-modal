import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';

import { AmlDashboardStore, CHECKPOINT_ACTIONS, CheckpointView, gbp } from '../core/aml-dashboard-store';
import { DialogShellComponent } from './dialog-shell.component';

/**
 * Edit one EDD checkpoint for one player (stakeholder, 1 Dec 2026).
 *
 * The checkpoints on the dashboard are global settings: the threshold and the
 * action are the same for every player in the band. This sets them for this
 * player alone, which is why the dialog says "for this player" three times -
 * the one mistake to prevent is an agent believing they changed the global
 * setting.
 *
 * Built as the score override is, on purpose: what it is, what saving does
 * (before, arrow, after), the answers, the reason. One pattern for "an agent
 * overrides what the system set" across the dashboard.
 */
@Component({
  selector: 'checkpoint-dialog',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatRadioModule, DialogShellComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view; as view) {
      <dialog-shell
        [heading]="resetting() ? 'Reset checkpoint' : view.checkpoint.override ? 'Edit checkpoint override' : 'Edit checkpoint'"
        (dismiss)="close()"
      >
        @if (!resetting()) {
          <div class="what">
            <p class="what__name">{{ view.checkpoint.measure }}</p>
            <p class="what__system">
              {{ view.checkpoint.label }}. What you set here applies to this player only.
            </p>
            <dl class="effect" aria-live="polite">
              <div class="effect__row">
                <dt>Threshold</dt>
                <dd>
                  <span class="effect__from">{{ nowThreshold }}</span>
                  <mat-icon class="effect__arrow" aria-hidden="true">arrow_forward</mat-icon>
                  <span class="sr-only">{{ amountChanged() ? 'changes to' : 'stays' }}</span>
                  <span class="effect__to">{{ amountValid() ? money(amount()) : 'not set' }}</span>
                  @if (!amountChanged()) {
                    <span class="effect__same">(unchanged)</span>
                  }
                </dd>
              </div>
              <div class="effect__row">
                <dt>Player position</dt>
                <dd>
                  <span class="effect__to">{{ reached }}</span>
                  @if (share(); as pct) {
                    <span class="effect__unit">is {{ pct }}% of the way</span>
                  }
                </dd>
              </div>
            </dl>
          </div>

          <label class="field field--first">
            <span class="field__label">Next threshold</span>
            <span class="money">
              <span class="money__sign" aria-hidden="true">£</span>
              <input
                class="days__input money__input"
                type="number"
                inputmode="numeric"
                min="1"
                step="500"
                aria-label="Next threshold in pounds"
                [attr.aria-invalid]="amountError() ? 'true' : null"
                [attr.aria-describedby]="amountError() ? 'amount-error' : 'amount-hint'"
                [value]="amount()"
                (focus)="amountLeft.set(false)"
                (blur)="amountLeft.set(true)"
                (input)="amount.set($any($event.target).valueAsNumber)"
              />
              <span class="days__unit">{{ view.checkpoint.measure.toLowerCase() }}</span>
            </span>
            @if (amountError()) {
              <span class="days__error" id="amount-error" role="alert">Enter a whole number of pounds, 1 or more</span>
            } @else {
              <span class="field__hint" id="amount-hint">Global setting: {{ view.checkpoint.threshold }}</span>
            }
          </label>

          <fieldset class="group">
            <legend class="group__label">Actions on crossing</legend>
            <mat-radio-group class="choices choices--stack" [value]="actions()" (change)="onActions($event)">
              @for (option of ACTIONS; track option) {
                <mat-radio-button [value]="option">{{ option ?? 'None' }}</mat-radio-button>
              }
            </mat-radio-group>
          </fieldset>

          <label class="field">
            <span class="field__label">Reason</span>
            <textarea
              class="field__input"
              rows="3"
              aria-required="true"
              aria-describedby="cp-reason-hint"
              [value]="reason()"
              (input)="reason.set($any($event.target).value)"
              placeholder="Why does this player need their own setting?"
            ></textarea>
            <span class="field__hint" id="cp-reason-hint">Required. It is recorded in the audit log.</span>
          </label>
        } @else {
          <div class="what">
            <p class="what__name">{{ view.checkpoint.measure }}</p>
            <p class="what__system">Resetting puts this player back on the global setting.</p>
            <dl class="effect">
              <div class="effect__row">
                <dt>Threshold</dt>
                <dd>
                  <span class="effect__from">{{ nowThreshold }}</span>
                  <mat-icon class="effect__arrow" aria-hidden="true">arrow_forward</mat-icon>
                  <span class="sr-only">changes to</span>
                  <span class="effect__to">{{ view.globalAmount === null ? 'none' : money(view.globalAmount) }}</span>
                </dd>
              </div>
              <div class="effect__row">
                <dt>On crossing</dt>
                <dd><span class="effect__to">{{ view.checkpoint.actions ?? 'None' }}</span></dd>
              </div>
            </dl>
          </div>
          <label class="field">
            <span class="field__label">Reason for resetting</span>
            <textarea
              class="field__input reset-reason"
              rows="3"
              aria-required="true"
              aria-describedby="cp-reset-hint"
              [value]="resetReason()"
              (input)="resetReason.set($any($event.target).value)"
              placeholder="What changed since the override was made?"
            ></textarea>
            <span class="field__hint" id="cp-reset-hint">Required. It is recorded in the audit log.</span>
          </label>
        }

        <ng-container dialogActions>
          @if (resetting()) {
            <button mat-button type="button" (click)="resetting.set(false)">Back</button>
            <button class="danger-button-filled" mat-flat-button type="button" [disabled]="!resetReason().trim()" (click)="reset()">
              Reset to global
            </button>
          } @else {
            @if (view.checkpoint.override) {
              <button class="revoke" mat-button type="button" (click)="startReset()">Reset to global</button>
            }
            <button mat-button type="button" (click)="close()">Cancel</button>
            <button mat-flat-button color="primary" type="button" [disabled]="!valid()" (click)="save()">
              Save override
            </button>
          }
        </ng-container>
      </dialog-shell>
    }
  `,
  styles: [
    `
      /* ---- what is being overridden, and what saving will do ----------- */
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
      /* The subject of the dialog, so it is set as one: a step up from the
         labels below it, on the panel itself rather than inside a box. */
      .what__name {
        margin: 0;
        font-size: 16px;
        line-height: 24px;
        font-weight: 600;
        color: var(--foreground-primary);
        text-wrap: balance;
      }
      .what__system {
        margin: 2px 0 0;
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      /**
       * Three readings down one column: the field, the total it feeds, the
       * rating the total gives. Labels share a left edge and values share
       * another, so a number, a pair of numbers and a pill all start on the
       * same line and the eye runs straight down them.
       *
       * Always three rows of 24px, whatever the answer below - so nothing
       * under this box moves when the answer changes.
       */
      .effect {
        display: grid;
        gap: var(--lds-core-spacing-1, 4px);
        margin: var(--lds-core-spacing-3, 12px) 0 0;
        padding: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-4, 16px);
        border-radius: 8px;
        background: var(--background-tertiary);
      }
      .effect__row {
        display: grid;
        grid-template-columns: 112px minmax(0, 1fr);
        align-items: center;
        min-height: 24px;
      }
      .effect dt {
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-secondary);
      }
      .effect dd {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 0;
        font-size: 14px;
        line-height: 20px;
        font-variant-numeric: tabular-nums;
      }
      /* What it is now recedes; what it will be is the reading. */
      .effect__from {
        color: var(--foreground-secondary);
      }
      .effect__to {
        font-weight: 600;
        color: var(--foreground-primary);
      }
      .effect__unit,
      .effect__same {
        color: var(--foreground-secondary);
      }
      mat-icon.effect__arrow {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }

      /* ---- the two questions ------------------------------------------- */
      .group {
        margin: var(--lds-core-spacing-5, 20px) 0 0;
        padding: 0;
        border: 0;
        min-width: 0;
      }
      .group__label,
      .field__label {
        padding: 0;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        color: var(--foreground-primary);
      }
      .choices {
        display: flex;
        flex-wrap: wrap;
        gap: 0 var(--lds-core-spacing-2, 8px);
        /* Material's radio carries 10px of touch padding around its circle;
           pull the group back so the circle, not the padding, lines up with
           the legend above it. */
        margin: 0 0 -10px -10px;
      }
      .choices--stack {
        flex-direction: column;
        align-items: flex-start;
      }
      .days {
        display: flex;
        align-items: center;
        gap: var(--lds-core-spacing-2, 8px);
      }
      /* On the right, where the eye finishes the line. */
      .days__ends {
        margin-left: var(--lds-core-spacing-2, 8px);
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .days__input {
        width: 76px;
        height: 36px;
        box-sizing: border-box;
        padding: 0 4px 0 12px;
        border: 1px solid var(--line-strong);
        border-radius: 8px;
        background: var(--panel);
        font: inherit;
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-primary);
        font-variant-numeric: tabular-nums;
        transition:
          border-color 150ms ease-out,
          color 150ms ease-out;
      }
      .days__unit {
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-primary);
      }
      /* The other answer is chosen: the number stays where it is, quieter,
         and pressing into it chooses this answer again. */
      .days--idle .days__input {
        border-color: var(--line);
        color: var(--foreground-secondary);
      }
      .days--idle .days__unit {
        color: var(--foreground-secondary);
      }
      .days__input[aria-invalid='true'] {
        border-color: var(--danger);
      }
      .days__error {
        /* Under the field, not under the radio's circle. */
        margin: 0 0 0 10px;
        font-size: 14px;
        line-height: 20px;
        color: var(--danger);
      }

      /* ---- why --------------------------------------------------------- */
      .field {
        display: grid;
        gap: var(--lds-core-spacing-2, 8px);
        margin-top: var(--lds-core-spacing-5, 20px);
      }
      .field__input {
        width: 100%;
        min-height: 80px;
        box-sizing: border-box;
        padding: 10px 12px;
        border: 1px solid var(--line-strong);
        border-radius: 8px;
        font: inherit;
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-primary);
        resize: vertical;
      }
      .field__input::placeholder {
        color: var(--foreground-secondary);
      }
      .field__hint {
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }
      .field__input:focus-visible,
      .days__input:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: -1px;
        border-color: var(--primary);
      }
      /* iOS zooms the page on focus into any field set under 16px. */
      @media (pointer: coarse) {
        .field__input,
        .days__input {
          font-size: 16px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .days__input {
          transition: none;
        }
      }
      /* Away from Save and Cancel: it undoes something, they do not. */
      .revoke {
        margin-right: auto;
        --mdc-text-button-label-text-color: var(--danger);
      }

      .effect__row {
        grid-template-columns: 124px minmax(0, 1fr);
      }
      .field--first {
        margin-top: var(--lds-core-spacing-5, 20px);
      }
      .money {
        display: flex;
        align-items: center;
        gap: var(--lds-core-spacing-2, 8px);
        margin-top: var(--lds-core-spacing-1, 4px);
      }
      .money__sign {
        color: var(--foreground-secondary);
      }
      .money__input.days__input {
        width: 128px;
      }
    `,
  ],
})
export class CheckpointDialogComponent {
  readonly store = inject(AmlDashboardStore);
  readonly ACTIONS = CHECKPOINT_ACTIONS;
  /** Read once: the dialog edits the checkpoint it was opened on. */
  readonly view: CheckpointView | null = this.store.targetCheckpoint();

  /** What the threshold is as the dialog opens, in words. */
  readonly nowThreshold =
    this.view?.checkpoint.override
      ? gbp(this.view.checkpoint.override.amount)
      : this.view?.globalAmount == null
        ? 'none'
        : gbp(this.view.globalAmount);
  readonly reached = this.view?.reached == null ? 'Not known' : gbp(this.view.reached);

  readonly amount = signal<number>(
    this.view?.checkpoint.override?.amount ?? this.view?.globalAmount ?? Math.max(500, (this.view?.reached ?? 0) * 2),
  );
  readonly actions = signal<string | null>(this.view?.checkpoint.override?.actions ?? this.view?.checkpoint.actions ?? null);
  readonly reason = signal(this.view?.checkpoint.override?.reason ?? '');

  readonly amountValid = computed(() => Number.isInteger(this.amount()) && this.amount() >= 1);
  readonly amountLeft = signal(false);
  readonly amountError = computed(() => !this.amountValid() && this.amountLeft());
  readonly amountChanged = computed(() => this.money(this.amount()) !== this.nowThreshold);
  readonly share = computed(() => {
    const reached = this.view?.reached;
    if (reached == null || !this.amountValid()) return null;
    return Math.min(100, Math.round((reached / this.amount()) * 100));
  });
  readonly valid = computed(() => this.amountValid() && this.reason().trim().length > 0);

  readonly resetting = signal(false);
  readonly resetReason = signal('');

  money(amount: number): string {
    return gbp(amount);
  }

  /** See onSpan in the score dialog: refuse anything that is not an answer. */
  onActions(event: unknown): void {
    const value = (event as { value?: unknown }).value;
    if (value === null || typeof value === 'string') this.actions.set(value);
  }

  save(): void {
    if (!this.view || !this.valid()) return;
    this.store.setCheckpointOverride(this.view.checkpoint.id, {
      amount: this.amount(),
      actions: this.actions(),
      reason: this.reason().trim(),
    });
  }

  startReset(): void {
    this.resetting.set(true);
    setTimeout(() => document.querySelector<HTMLElement>('checkpoint-dialog .reset-reason')?.focus());
  }

  reset(): void {
    const reason = this.resetReason().trim();
    if (!this.view || !reason) return;
    this.store.resetCheckpoint(this.view.checkpoint.id, reason);
  }

  close(): void {
    this.store.checkpointTarget.set(null);
  }
}
