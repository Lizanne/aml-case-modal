import { ChangeDetectionStrategy, Component, OnDestroy, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';

import { CaseStore } from '../core/case-store';
import { StampPipe } from '../core/format';
import { riskTooltip } from '../core/risk-assessment';
import { RiskStatusComponent } from './risk-status.component';

/**
 * The Risk assessment tab. It replaced the snapshot.
 *
 * Grouped player information, section by section, with the risk on every
 * field that can carry one. Account information is informational and shows
 * no status at all - only the fields that can be a risk say whether they are.
 *
 * Each row: the label and an info button on line one, the status on the
 * right of that line; the value below. The info button's tooltip says what
 * the field is and when it counts as a risk - text only, so a hover tooltip
 * is enough, and the button makes it reachable by keyboard.
 *
 * The status is a label; the action sits beside it. While the agent can
 * assess, a field still to assess carries an Assess button and an assessed
 * one a Change assessment icon button - both open the Assess risk form in the
 * workflow. Once the assessment is finalised, the case is resolved or the
 * lock is someone else's, the buttons go and the statuses stay.
 *
 * Resync is always on screen, in the header. It asks first, then covers the
 * section with a Resyncing overlay until the new values are in.
 */
@Component({
  selector: 'risk-assessment',
  standalone: true,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    StampPipe,
    RiskStatusComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ra-head">
      <div class="ra-head__text">
        <p class="ra-head__label">Generated</p>
        <p class="ra-head__value">{{ store.riskGeneratedAt() | stamp }}</p>
      </div>
      @if (!store.isResolved()) {
        <!--
          Always visible. When it cannot be used it is disabledInteractive -
          Material's disabled look and aria-disabled, but still focusable -
          so focus is not dropped while a resync runs, and a keyboard user can
          reach it and hear why through the described-by line. The tooltip
          says the same on hover.
        -->
        <button
          mat-stroked-button
          type="button"
          class="ra-head__resync"
          [disabled]="!store.canResync()"
          disabledInteractive
          [attr.aria-describedby]="store.resyncBlockReason() ? 'ra-resync-why' : null"
          [matTooltip]="store.resyncBlockReason() ?? ''"
          [matTooltipDisabled]="store.canResync()"
          #resyncTip="matTooltip"
          (click)="onResync()"
        >
          <mat-icon>sync</mat-icon>
          Resync
        </button>
        <span id="ra-resync-why" class="ra-sr">{{ store.resyncBlockReason() }}</span>
      }
    </div>

    <!--
      What needs doing, where the eye lands. The count is a toggle: pressed,
      the panel shows only the fields still to assess - all of them at once,
      under their own section bands, however far apart they sit in the full
      list - and "Show all" brings the rest back. After it, the sections by
      result, in the pills' inks (feedback 12 Nov 2026): "Nothing to assess"
      is gone, because the chip bar already says so.
    -->
    <p class="ra-sum">
      @if (counts().todo > 0 || filtered()) {
        <button
          type="button"
          class="ra-sum__filter"
          [attr.aria-pressed]="filtered()"
          (click)="toggleToAssess()"
        >
          {{ counts().todo }} to assess
        </button>
        <span class="ra-sum__dot" aria-hidden="true">·</span>
      }
      <span class="ra-sum__part ra-sum__part--risk">{{ counts().sectionsRisk }} {{ counts().sectionsRisk === 1 ? 'section' : 'sections' }} high risk</span>
      <span class="ra-sum__dot" aria-hidden="true">·</span>
      <span class="ra-sum__part ra-sum__part--no-risk">{{ counts().sectionsNoRisk }} low risk</span>
      @if (filtered()) {
        <span class="ra-sum__dot" aria-hidden="true">·</span>
        <button type="button" class="ra-sum__all" (click)="toggleToAssess()">Show all</button>
      }
    </p>

    @if (store.riskFinalization(); as done) {
      <p class="ra-final">
        <mat-icon fontSet="material-icons-outlined" aria-hidden="true">task_alt</mat-icon>
        Finalised by {{ done.actor }} · {{ done.at | stamp }}
      </p>
    }

    <div class="ra-body" [attr.aria-busy]="store.resyncing()">
      @for (group of store.riskSections(); track group.section) {
        @if (shownFields(group).length > 0) {
        <section class="ra-sec" [attr.aria-labelledby]="sectionId(group.section)">
          @if (isInformational(group)) {
            <!--
              Informational only, so it opens closed: six rows of context
              that have no status and nothing to do, which put the first
              field needing the agent a screenful down. Its place at the top
              is kept, so the PDF's order is still recognisable.
            -->
            <h3 class="ra-sec__title ra-sec__title--toggle" [id]="sectionId(group.section)">
              <button
                type="button"
                class="ra-toggle"
                [attr.aria-expanded]="store.accountInfoExpanded()"
                [attr.aria-controls]="sectionId(group.section) + '-list'"
                (click)="store.accountInfoExpanded.set(!store.accountInfoExpanded())"
              >
                <!-- Label first, chevron last: every band's title starts on the
                     same gutter whether or not it is a disclosure. -->
                <span class="ra-sec__label">{{ group.section }}</span>
                <span class="ra-toggle__count">· {{ group.fields.length }} fields</span>
                <!-- One chevron that turns, not two that swap: the turn is
                     what says the same control now does the opposite. -->
                <mat-icon class="ra-toggle__icon" aria-hidden="true">expand_more</mat-icon>
              </button>
            </h3>
          } @else {
            <!-- The section's own result on its band (feedback 12 Nov 2026):
                 Action required while any field is, High risk if any field
                 is, Low risk otherwise - the same rule the finalise table uses. -->
            <h3 class="ra-sec__title" [id]="sectionId(group.section)">
              <span class="ra-sec__label">{{ group.section }}</span>
              <risk-status class="ra-sec__status" size="sm" [status]="sectionStatus(group)" />
            </h3>
          }
          @if (!isInformational(group) || infoRendered()) {
          <!-- The fold only does anything on the informational block. It is
               inert while it closes, so focus cannot land in rows that are
               on their way out. -->
          <div
            class="ra-fold"
            [class.ra-fold--anim]="isInformational(group)"
            [class.ra-fold--open]="!isInformational(group) || store.accountInfoExpanded()"
            [attr.inert]="isInformational(group) && !store.accountInfoExpanded() ? '' : null"
          >
          <ul class="ra-list" [id]="sectionId(group.section) + '-list'">
            @for (field of shownFields(group); track field.def.id) {
              <!--
                The row whose assessment is open in the workflow is tinted,
                and stays tinted while the form is up. It answers the PRD's
                question - which workflow action did this row open - the same
                way the old viewed-snapshot card did: one tinted thing, held
                until the form is saved or cancelled. aria-current carries it
                for a screen reader.
              -->
              <li
                class="ra-row"
                [class.ra-row--open]="isOpen(field.def.id)"
                [attr.aria-current]="isOpen(field.def.id) ? 'true' : null"
                [attr.data-field]="field.def.id"
              >
                <div class="ra-row__main">
                  <div class="ra-row__head">
                    <span class="ra-row__label">{{ field.def.label }}</span>
                    <button
                      type="button"
                      class="ra-info"
                      [attr.aria-label]="'About ' + field.def.label"
                      [matTooltip]="tooltip(field.def)"
                      matTooltipClass="ra-tooltip"
                      matTooltipPosition="above"
                    >
                      <mat-icon fontSet="material-icons-outlined" aria-hidden="true">info</mat-icon>
                    </button>
                  </div>
                  <div class="ra-row__value">
                    @for (line of field.value; track $index) {
                      <span class="ra-row__line">{{ line }}</span>
                    }
                    <!--
                      The way to the full detail, as the last value line: a
                      text link in the row action's vocabulary. It opens the
                      player's list on the page behind the modal - same tab,
                      so no new-tab glyph, and no glyph at all: the row's
                      other links (Change, Assess risk) are bare words too.
                      The prototype has no such page, so the press stops here.
                    -->
                    @if (field.def.link; as link) {
                      <a class="ra-link" [href]="link.href" (click)="$event.preventDefault()">{{ link.label }}</a>
                    }
                  </div>
                </div>
                <!--
                  The status column: the pill, and under it how it was set and
                  the action on it - Auto for the system's call, Manual for an
                  agent's, and the verb as a text link. On the right so the
                  provenance plainly belongs to the status, and on the value's
                  row so it costs no height (feedback 12 Nov 2026). Shown
                  whether or not the agent can act, so the lock never changes
                  a row's height.
                -->
                @if (field.status !== 'informational') {
                  <div class="ra-row__side">
                    <risk-status class="ra-row__status" size="sm" [status]="field.status" />
                    <p class="ra-row__meta">
                      @if (provenance(field); as how) {
                        <span>{{ how }}</span>
                      }
                      @if (isOpen(field.def.id)) {
                        @if (provenance(field)) { <span class="ra-row__sep" aria-hidden="true">·</span> }
                        <span class="ra-row__assessing">Assessing</span>
                      } @else if (store.canAssessRisk()) {
                        @if (provenance(field)) { <span class="ra-row__sep" aria-hidden="true">·</span> }
                        @if (field.status === 'action-required') {
                          <button
                            type="button"
                            class="ra-act ra-act--assess"
                            [attr.aria-label]="'Assess risk - ' + field.def.label"
                            (click)="store.assessRisk(field.def.id)"
                          >
                            Assess risk
                          </button>
                        } @else {
                          <button
                            type="button"
                            class="ra-act ra-act--change"
                            [attr.aria-label]="'Change assessment of ' + field.def.label"
                            (click)="store.assessRisk(field.def.id)"
                          >
                            Change
                          </button>
                        }
                      }
                    </p>
                  </div>
                }
              </li>
            }
          </ul>
          </div>
          }
        </section>
        }
      }

      @if (store.resyncing()) {
        <div class="ra-overlay">
          <div class="ra-overlay__inner">
            <mat-spinner diameter="24" strokeWidth="3" aria-hidden="true" />
            <p class="ra-overlay__text">Resyncing</p>
          </div>
        </div>
      }
    </div>

    <!-- Announced, not shown: the overlay and the workflow entry are what a
         sighted agent reads. -->
    <p class="ra-live" role="status" aria-live="polite">
      {{ store.resyncing() ? 'Resyncing risk assessment' : (viewNote() || store.lastResyncSummary()) }}
    </p>
  `,
  styles: [
    `
      :host {
        display: block;
        /* The body's side padding, which the full-bleed pieces (section bands,
           the open row) pay back as their own so content stays on the gutter.
           20 on the desktop panel, 16 narrow - both on the LDS scale. */
        --ra-gutter: var(--lds-core-spacing-5);
      }
      @media (max-width: 719.98px) {
        :host {
          --ra-gutter: var(--lds-core-spacing-4);
        }
      }
      /* The snapshot header's geometry, kept: label over value on the left,
         the one control on the right, a 40px floor so nothing jumps. */
      .ra-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 40px;
      }
      .ra-head__text {
        min-width: 0;
      }
      .ra-head__label {
        margin: 0;
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }
      .ra-head__value {
        margin: 2px 0 0;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        color: var(--foreground-primary);
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .ra-head__resync {
        padding-left: 16px;
        padding-right: 16px;
      }
      .ra-head__resync mat-icon.mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
      }
      /* The summary: 12/16 secondary, one line, the jump as a text link. */
      .ra-sum {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0 6px;
        margin: 8px 0 0;
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      /* The section counts in the inks their pills wear. */
      .ra-sum__part--risk {
        color: var(--danger-deep);
        font-weight: 600;
      }
      .ra-sum__part--no-risk {
        color: var(--success);
        font-weight: 600;
      }
      .ra-sum__filter,
      .ra-sum__all {
        padding: 0;
        border: 0;
        background: none;
        font: inherit;
        font-weight: 600;
        color: var(--link);
        cursor: pointer;
        border-radius: 2px;
        transition: color 150ms ease-out;
      }
      .ra-sum__filter:hover,
      .ra-sum__all:hover {
        color: var(--link-hover);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      /* Pressed: the underline stays, and the colour is the panel's own
         ink - a view that is ON is a fact, no longer an invitation. */
      .ra-sum__filter[aria-pressed='true'] {
        color: var(--foreground-primary);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .ra-sum__filter:focus-visible,
      .ra-sum__all:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .ra-final {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 12px 0 0;
        font-size: 14px;
        line-height: 20px;
        color: var(--success);
      }
      .ra-final mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
        flex: none;
      }
      /* isolation keeps the bands' and overlay's z-index local: they stack
         against each other, never against the modal's own popovers. */
      .ra-body {
        position: relative;
        isolation: isolate;
        margin-top: var(--lds-core-spacing-2);
      }
      /**
       * A section break has to be visibly larger than the row rhythm it
       * interrupts. Rows sit 21px apart; a title used to sit 26px above its
       * section in the same ink as the values, and the list read as one run.
       *
       * The title is a BAND now: --page fill to the panel edges, a hairline
       * on top, 16 (spacing-4) of clear space above it, and primary ink so
       * it outranks the row labels it introduces. It is also sticky inside
       * its section, so the current section's name stays at the top of the
       * scroll area until the next band pushes it off. The fill is what lets
       * it cover rows passing beneath.
       */
      .ra-sec {
        padding-top: var(--lds-core-spacing-4);
      }
      .ra-sec__title {
        position: sticky;
        /* The body has 16px of top padding, and a sticky offset is measured
           from inside it - at 0 the band stopped 16px short of the top and a
           strip of scrolled rows showed above it. */
        top: calc(-1 * var(--lds-core-spacing-4));
        z-index: 1;
        margin: 0 calc(-1 * var(--ra-gutter));
        padding: var(--lds-core-spacing-2) var(--ra-gutter);
        /* --background-tertiary, a step down from --page: the band has to
           read as a band against the white rows, and --page barely did. */
        background: var(--background-tertiary);
        border-top: var(--lds-core-spacing-px) solid var(--line);
        /* The field label's size (14/20), not a step under it: a heading
           smaller than what it introduces did not stand out. Caps, tracking
           and the band are what rank it above the labels. */
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--foreground-primary);
      }
      /* The informational block's title is its disclosure: the whole title
         line is the button, so there is no small chevron to hunt for. */
      /* The disclosure is the band's content: same band, a button inside it.
         The button's own 4px of padding is paid back with a negative margin
         so its label stays on the gutter like every other title. */
      .ra-toggle {
        display: inline-flex;
        align-items: center;
        gap: var(--lds-core-spacing-1);
        margin: calc(-1 * var(--lds-core-spacing-1)) 0 calc(-1 * var(--lds-core-spacing-1)) calc(-1 * var(--lds-core-spacing-1));
        padding: var(--lds-core-spacing-1);
        border: 0;
        border-radius: 4px;
        background: none;
        font: inherit;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--foreground-primary);
        cursor: pointer;
      }
      .ra-toggle:hover {
        color: var(--foreground-primary);
        background: var(--colors-alpha-alpha-soft-hover, rgba(0, 0, 0, 0.06));
      }
      .ra-toggle:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 0;
      }
      mat-icon.ra-toggle__icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
        transition: transform 200ms var(--ease-out);
      }
      .ra-toggle[aria-expanded='true'] .ra-toggle__icon {
        transform: rotate(180deg);
      }
      /**
       * The informational block opens rather than appears: the sections
       * below it move down by six rows, and a 200ms slide is what lets the
       * eye keep hold of the one it was reading.
       *
       * A grid row from 0fr to 1fr, because that animates to the content's
       * own height without measuring it. Transitions, not keyframes, so a
       * second press mid-way turns it round from where it is. The start of
       * the opening comes from @starting-style, since the block is created
       * already open; a browser without it simply opens at once.
       */
      .ra-fold--anim {
        display: grid;
        grid-template-rows: 0fr;
        opacity: 0;
        transition:
          grid-template-rows 200ms var(--ease-out),
          opacity 200ms var(--ease-out);
      }
      .ra-fold--anim > .ra-list {
        min-height: 0;
        overflow: hidden;
      }
      .ra-fold--anim.ra-fold--open {
        grid-template-rows: 1fr;
        opacity: 1;
      }
      @starting-style {
        .ra-fold--anim.ra-fold--open {
          grid-template-rows: 0fr;
          opacity: 0;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .ra-fold--anim {
          transition: opacity 200ms ease-out;
        }
        mat-icon.ra-toggle__icon {
          transition: none;
        }
      }
      .ra-toggle__count {
        font-weight: 400;
        letter-spacing: 0.04em;
      }
      .ra-list {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      /* Rows, not cards: a rule between them, nothing around them. */
      .ra-row {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 10px 0;
        border-bottom: 1px solid var(--line);
      }
      .ra-row__main {
        flex: 1;
        min-width: 0;
      }
      /* The status column: pill on the head's row, provenance and action
         right-aligned beneath it. */
      /* The pill sits 2px down in the head's 24px, so 6px under it puts the
         meta line on the first value line's row: both start 28px into the
         row and share its 20px line box. */
      .ra-row__side {
        flex: none;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: var(--lds-core-spacing-1-5);
        padding-top: var(--lds-core-spacing-0-5);
      }
      .ra-row:last-child {
        border-bottom: 0;
      }
      /**
       * The open row's tint runs to the panel edges, not to the text: it
       * bleeds into the body's gutter and pays it back as padding, so the
       * content stays on the shared gutter and only the fill moves - the
       * same trick the section bands and the Past AML cases rows use.
       */
      .ra-row--open {
        margin: 0 calc(-1 * var(--ra-gutter));
        padding-left: var(--ra-gutter);
        padding-right: var(--ra-gutter);
        background: var(--color-background-info);
      }
      /* Primary ink, not blue: it sits where Change does, and a blue word
         there would read as a link that does nothing. The tint carries the
         colour; the word carries the state. 16.31:1 on the tint. */
      .ra-row__assessing {
        font-weight: 600;
        color: var(--foreground-primary);
      }
      .ra-row__head {
        display: flex;
        align-items: center;
        gap: 4px;
        min-height: 24px;
      }
      .ra-row__label {
        min-width: 0;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        color: var(--foreground-primary);
      }
      .ra-sec__title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .ra-sec__status {
        text-transform: none;
        letter-spacing: normal;
      }
      /**
       * The row's action: a text link on the provenance line, in the summary
       * jump's vocabulary - the same verb, the same look. 16px tall to look
       * at, 40px to hit; the extra lands in the row padding, and meets the
       * next row's info button without overlapping it.
       */
      .ra-act {
        position: relative;
        padding: 0;
        border: 0;
        background: none;
        font: inherit;
        font-weight: 600;
        color: var(--link);
        cursor: pointer;
        border-radius: 2px;
        transition: color 150ms ease-out;
      }
      /* 20px tall, 36 to hit - the most that collides with nothing: 4 up
         stops 2px short of the pill (a press there must not read as Change),
         12 down stops 1px short of the next row's info button. */
      .ra-act::before {
        content: '';
        position: absolute;
        inset: -4px -4px -12px;
      }
      .ra-act:hover {
        color: var(--link-hover);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .ra-act:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .ra-row__sep {
        margin: 0 6px;
      }
      /**
       * The section link under the value lines. Same ink and weight as the
       * row action, so there is one kind of link in a row. 20px tall to look
       * at, 40 to hit: 8 up stays inside the value column's own line gap, 12
       * down lands in the row padding and stops short of the next row.
       */
      .ra-link {
        position: relative;
        align-self: flex-start;
        font-weight: 600;
        color: var(--link);
        text-decoration: none;
        border-radius: 2px;
        transition: color 150ms ease-out;
      }
      .ra-link::before {
        content: '';
        position: absolute;
        inset: -8px -4px -12px;
      }
      .ra-link:hover {
        color: var(--link-hover);
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .ra-link:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
      .ra-info {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: transparent;
        color: var(--foreground-secondary);
        cursor: help;
      }
      /* 24px to look at, 40px to hit: the extra lands in the row's own padding. */
      .ra-info::before {
        content: '';
        position: absolute;
        inset: -8px;
      }
      .ra-info:hover {
        background: var(--colors-alpha-alpha-soft-hover, rgba(0, 0, 0, 0.06));
        color: var(--foreground-primary);
      }
      .ra-info:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 0;
      }
      .ra-info mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
      }
      .ra-row__value {
        display: flex;
        flex-direction: column;
        /* spacing-1 under the head: the pill fills the head's 24px, so this
           is the whole gap between the pill and the first value line. */
        margin-top: var(--lds-core-spacing-1);
        /* spacing-1 between lines, as the Figma row has: it is what tells a
           second item from a wrapped first one, and it gives the section link
           the same breath as the lines above it. */
        gap: var(--lds-core-spacing-1);
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }
      .ra-row__meta {
        margin: 0;
        font-size: 12px;
        /* The value line's box, so the two lines' text shares a centre. */
        line-height: 20px;
        text-align: right;
        white-space: nowrap;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      .ra-row__meta:empty {
        display: none;
      }
      /**
       * The overlay covers the section, not the tab bar or the header: the
       * agent can still see what is being resynced and when it was last done.
       * The message sticks to the top of the visible area, so it is on screen
       * however far down the list the agent had scrolled.
       */
      .ra-overlay {
        position: absolute;
        /* Out to the panel's edges, not the body's. The section bands (and
           the open row) are full-bleed: they reach a gutter past the body on
           each side, so a veil that stopped at the body left the end of
           every band showing at full strength - two grey boxes down the left
           edge and two down the right. */
        inset: 0 calc(-1 * var(--ra-gutter));
        /* Above the sticky bands. */
        z-index: 2;
        background: color-mix(in srgb, var(--panel) 82%, transparent);
      }
      .ra-overlay__inner {
        position: sticky;
        top: 96px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        padding-top: 48px;
      }
      .ra-overlay__text {
        margin: 0;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        color: var(--foreground-primary);
      }
      @media (prefers-reduced-motion: reduce) {
        .ra-overlay mat-spinner {
          display: none;
        }
      }
      .ra-live,
      .ra-sr {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
        margin: 0;
      }
    `,
  ],
})
export class RiskAssessmentComponent implements OnDestroy {
  readonly store = inject(CaseStore);

  /**
   * Whether the informational rows are in the DOM. True as soon as the block
   * is opened; false 200ms after it is closed, which is the length of the
   * close. The rows are gone, not hidden, once it has finished.
   */
  readonly infoRendered = signal(this.store.accountInfoExpanded());
  private foldTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onFold = effect(
    () => {
      const open = this.store.accountInfoExpanded();
      if (this.foldTimer) clearTimeout(this.foldTimer);
      this.foldTimer = null;
      if (open) this.infoRendered.set(true);
      else this.foldTimer = setTimeout(() => this.infoRendered.set(false), 200);
    },
    { allowSignalWrites: true },
  );

  ngOnDestroy(): void {
    if (this.foldTimer) clearTimeout(this.foldTimer);
  }
  readonly tooltip = riskTooltip;

  @ViewChild('resyncTip') private resyncTip?: MatTooltip;
  private tipTimer: ReturnType<typeof setTimeout> | null = null;

  /** What the panel adds up to. The chip bar shows the same "to assess" count. */
  readonly counts = computed(() => {
    const fields = this.store.riskFields();
    const sections = this.store.riskSections().filter((g) => !this.isInformational(g));
    const status = (g: { fields: { status: string }[] }) => this.sectionStatus(g);
    return {
      todo: fields.filter((f) => f.status === 'action-required').length,
      risk: fields.filter((f) => f.status === 'risk').length,
      noRisk: fields.filter((f) => f.status === 'no-risk').length,
      sectionsRisk: sections.filter((g) => status(g) === 'risk').length,
      sectionsNoRisk: sections.filter((g) => status(g) === 'no-risk').length,
    };
  });

  /**
   * A section's result, the finalise table's rule with the pending case
   * added: Action required while any field is, High risk if any field
   * is, Low risk otherwise.
   */
  sectionStatus(group: { fields: { status: string }[] }): 'action-required' | 'risk' | 'no-risk' {
    if (group.fields.some((f) => f.status === 'action-required')) return 'action-required';
    if (group.fields.some((f) => f.status === 'risk')) return 'risk';
    return 'no-risk';
  }

  isInformational(group: { fields: { status: string }[] }): boolean {
    return group.fields.every((f) => f.status === 'informational');
  }

  /**
   * Resync pressed. When it is available this opens the confirm. When it is
   * not, the press is not ignored: the reason shows as the tooltip for a
   * moment, which is what a hover gets - a press on an unavailable control
   * should explain itself rather than do nothing.
   */
  onResync(): void {
    if (this.store.canResync()) {
      this.store.requestResync();
      return;
    }
    const tip = this.resyncTip;
    if (!tip) return;
    tip.show(0);
    if (this.tipTimer) clearTimeout(this.tipTimer);
    this.tipTimer = setTimeout(() => tip.hide(0), 2000);
  }

  /** For the live region: what the view is showing, once it has been toggled. */
  readonly viewNote = computed(() => {
    const only = this.store.toAssessOnly();
    if (only === null) return this.viewTouched() ? 'Showing all fields' : '';
    return `Showing ${only.size} ${only.size === 1 ? 'field' : 'fields'} to assess`;
  });
  private readonly viewTouched = signal(false);

  /** Whether the "to assess" view is on. */
  readonly filtered = computed(() => this.store.toAssessOnly() !== null);

  /**
   * The summary's count, pressed: pin every field still to assess and show
   * only those - both of them on one screen, with nothing to scroll past.
   * Pressed again, or "Show all": the whole panel. A field assessed while
   * the view is on stays in it, so the agent watches the two amber pills
   * turn and nothing disappears from under the pointer.
   */
  toggleToAssess(): void {
    this.viewTouched.set(true);
    if (this.store.toAssessOnly()) {
      this.store.toAssessOnly.set(null);
      return;
    }
    const ids = this.store
      .riskFields()
      .filter((f) => f.status === 'action-required')
      .map((f) => f.def.id);
    this.store.toAssessOnly.set(new Set(ids));
  }

  /** The rows a section shows: all of them, or, in the "to assess" view, the pinned ones and any new Action required. */
  shownFields<T extends { def: { id: string }; status: string }>(group: { fields: T[] }): T[] {
    const only = this.store.toAssessOnly();
    if (!only) return group.fields;
    return group.fields.filter((f) => only.has(f.def.id) || f.status === 'action-required');
  }

  /**
   * How the status was set: Manual by an agent, Auto by the system. Who and
   * when live on the outcome card in the workflow. Nothing yet while the
   * field is Action required - the link beside it says what to do.
   */
  provenance(field: { status: string; assessedBy?: string | null }): string {
    if (field.assessedBy) return 'Manual';
    return field.status === 'action-required' ? '' : 'Auto';
  }

  /** Whether this field's assessment form is the one open in the workflow. */
  isOpen(fieldId: string): boolean {
    const d = this.store.draft();
    return !!d && d.actionType === 'assess-risk' && d.riskFieldId === fieldId;
  }

  sectionId(section: string): string {
    return `ra-sec-${section.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  }
}
