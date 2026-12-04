import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, HostListener, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';

import { AmlDashboardStore, DashboardTab, ScoreRow } from '../core/aml-dashboard-store';
import { ScoreParameter, RiskBand, RiskBandId } from '../core/aml-risk';
import { CaseStore } from '../core/case-store';
import { StampPipe } from '../core/format';
import { UK_DATE_FORMATS, UkDateAdapter } from '../core/uk-date-adapter';
import { WorkspaceStore } from '../core/workspace-store';
import { PillComponent, PillTone } from './ui-pill.component';

/**
 * A band is a pill tone and nothing else: no colour is made for the rating.
 * Critical is the same red as high, filled - the step the SLA pill already
 * takes from "at risk" to "breached".
 */
const BAND_TONE: Record<RiskBandId, PillTone> = {
  low: 'success',
  medium: 'warn',
  high: 'danger',
  critical: 'danger-solid',
};

const TABS: readonly DashboardTab[] = ['overview', 'archive', 'audit'];

const RELATIVE = new Intl.RelativeTimeFormat('en-GB', { numeric: 'always' });

/** yyyy-mm-dd in the zone the stamps are printed in, to compare with a date field. */
const LOG_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });

/** A picked date as yyyy-mm-dd, from its own calendar day. */
const dayKey = (date: Date | null | undefined): string =>
  date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : '';

const DAY = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * APP-17691: the AML dashboard that replaces the AML Risks tab in player
 * details. Reached from Menu, SG / AML, AML Dashboard.
 *
 * What is on the first screen is decided by requirement 1: the current risk
 * must be visible the moment the dashboard opens. So the rating, the score and
 * the active case sit above the tabs and stay there on every tab; the tabs
 * change only what is underneath.
 */
@Component({
  selector: 'aml-dashboard',
  standalone: true,
  imports: [DecimalPipe, ReactiveFormsModule, MatButtonModule, MatDatepickerModule, MatIconModule, MatMenuModule, MatTabsModule, MatTooltipModule, PillComponent, StampPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
    { provide: DateAdapter, useClass: UkDateAdapter },
    { provide: MAT_DATE_FORMATS, useValue: UK_DATE_FORMATS },
  ],
  template: `
    <section class="ad" aria-labelledby="ad-title">
      <header class="ad__head">
        <h2 class="ad__title" id="ad-title">AML dashboard</h2>
        <!-- Leaves the Back Office for Confluence, in a new tab - which is
             what the glyph says. The links in the case modal lost theirs
             because they stopped doing that; this one still does. -->
        <a class="ad__doc" [href]="DOCS_URL" target="_blank" rel="noopener noreferrer">
          AML framework documentation
          <mat-icon aria-hidden="true">open_in_new</mat-icon>
          <span class="sr-only">(opens in a new tab)</span>
        </a>
        <!-- The cases table's refresh button, on purpose: same square, same
             glyph, same turn. In the header because it re-reads the whole
             page, not one card. It does not touch "Updated": that is when the
             score last changed, and re-reading it changes nothing. -->
        <button
          mat-stroked-button
          type="button"
          class="ad__refresh"
          [class.is-spinning]="spinning()"
          (click)="refresh()"
          matTooltip="Refresh dashboard"
          aria-label="Refresh dashboard"
        >
          <mat-icon>refresh</mat-icon>
        </button>
        <span class="sr-only" role="status">{{ refreshed() }}</span>
      </header>

      <!-- ------------------------------------------------ current risk -->
      <!-- ------------------------------------------------ current risk -->
      <!--
        One card, two halves: how high the risk is, and what is making it so.
        The active case is a line of text here, not a card of its own - the
        widget above already carries the case and its Open button, and two of
        those 150px apart was one too many.
      -->
      <div class="hero card" [attr.data-band]="store.band().id">
        <div class="risk">
          <div class="risk__head">
            <h3 class="eyebrow">Current AML risk</h3>
            <!-- How fresh the number is. Relative, because "4 days ago" is the
                 question being asked. The exact time is a tooltip on a
                 focusable element, not a title attribute: a title is reached
                 by a mouse and nothing else. -->
            @if (store.updatedAt(); as at) {
              <p class="risk__updated">
                Updated
                <time class="risk__when" tabindex="0" [attr.datetime]="at" [matTooltip]="at | stamp" matTooltipPosition="above">{{ since(at) }}</time>
              </p>
            }
          </div>
          <!--
            The score leads, in ink, at twice its old size; the rating and how
            far the next one is sit beside it (1 Dec 2026, chosen from four
            versions in a picker). Rejected: "Meter" - four tall coloured
            blocks, whose strongest colour sat on bands the player is not in;
            "Solid" - the rating half as one block of the rating's colour,
            too heavy for a page opened all day and with no system pill on
            it; and a score in the rating's colour, which Liz turned back to
            ink: the number is the fact, the pill says what it means.
          -->
          <div class="risk__top">
            <span class="risk__score">{{ store.total() | number }}</span>
            <div class="risk__side">
              <ui-pill class="risk__band" rim [tone]="tone(store.band())">{{ store.band().label }}</ui-pill>
              @if (store.nextBand(); as next) {
                <span class="risk__next">{{ next.start - store.total() }} points to {{ next.label }}</span>
              } @else {
                <!-- Critical has no next band; the line still says where the player stands. -->
                <span class="risk__highest">The highest rating</span>
              }
            </div>
          </div>

          <!-- One picture, one sentence for a screen reader. The four ranges
               are printed under the bar, so the thresholds need no tooltip. -->
          <div class="scale" role="img" [attr.aria-label]="scaleLabel()">
            <!--
              A gauge that fills from 0. Every band the score has passed is
              full in its own strong colour, the player's band is filled as
              far as the score has got, and the bands ahead stay pale. The
              segments are as wide as their point ranges. Critical has no
              upper limit, so it is a short cap that fills over its first 50
              points: from 250 it is full, with the marker on the end.
            -->
            <div
              class="scale__track"
              [attr.data-band]="store.band().id"
              [style.grid-template-columns]="columns"
              [style.--i]="position().index"
              [style.--f]="position().along"
              [style.--g]="store.bands.length - 1"
            >
              @for (band of store.bands; track band.id; let i = $index) {
                <span class="scale__seg" [attr.data-band]="band.id" [class.is-current]="band.id === store.band().id">
                  <span class="scale__fill" [style.transform]="'scaleX(' + fill(i) + ')'"></span>
                </span>
              }
              <span class="scale__rail">
                <span class="scale__marker"></span>
              </span>
            </div>
            <div class="scale__legend" aria-hidden="true" [style.grid-template-columns]="columns">
              @for (band of store.bands; track band.id) {
                <span class="scale__key" [class.is-current]="band.id === store.band().id">
                  <span class="scale__name">{{ band.label }}</span>
                  <span class="scale__range">{{ range(band) }}</span>
                </span>
              }
            </div>
          </div>

          <!-- Two lines, always two: where the rating stands, then the case.
               Run together they wrapped at some widths and not at others, and
               the card's height followed. -->
          <div class="risk__foot">
            <p class="risk__standing">
            <!-- New this morning, or standing for months: the rating alone
                   does not say. A date, not "3 days ago" - it is a fact about
                   the player, and it is quoted in case notes. -->
              @if (store.ratingSince(); as since) {
                <span class="risk__since">{{ store.band().label }} since {{ since | stamp: 'date' }}</span>
              }
            </p>
            <p class="risk__case">
            @if (hasActiveCase()) {
                <span class="case">
                  Active case
                  <button class="text-btn case__link" type="button" (click)="ws.open('aml')">#AML-1042</button>
                  · {{ cases.severity() }} · opened {{ cases.createdAt() | stamp: 'date' }}
                  <!-- Only when it is somebody else's. The link still opens the
                       case - reading it is not what the lock guards - and the
                       panel's own band says what can and cannot be done. -->
                  @if (cases.lockState() === 'locked-to-other') {
                    · <span class="case__lock">locked to {{ cases.lockOwner()?.name }}</span>
                  }
                </span>
              } @else {
                <!-- Nested, not "@else if (...; as made)": Angular 17 has no alias
                     on an else-if. -->
                @if (store.createdCase(); as made) {
                  <span class="case">
                    Active case #{{ made.id }} · {{ made.severity }} · opened {{ made.opened | stamp: 'date' }}
                  </span>
                } @else {
                  <!-- Create lives beside the fact that makes it possible. One
                       open case per player (rule 1), so with a case active there
                       is nothing to offer and the button is not here. -->
                  <span class="case">
                    No active AML case
                    <button class="text-btn case__create" type="button" (click)="store.creatingCase.set(true)">
                      Create AML case
                    </button>
                  </span>
                }
              }
            </p>
          </div>
        </div>

        <!--
          Every section and what it adds, all six, always (stakeholder, 1 Dec
          2026). The five biggest fields with a "Show all" was the right
          answer to "what is driving this" and the wrong one to "show me
          everything": an agent had to open something or scroll to see the
          rest. Six sections fit without either, and each opens its own
          fields - all of them, scoring or not - over the card.
        -->
        <div class="why">
          <h3 class="eyebrow" id="ad-why">What is adding points</h3>
          <ul class="secs" aria-labelledby="ad-why">
            @for (section of store.sections(); track section.category) {
              <li>
                <button
                  class="secs__btn"
                  type="button"
                  [class.is-zero]="section.points === 0"
                  #trigger="matMenuTrigger"
                  [matMenuTriggerFor]="sectionMenu"
                  [matMenuTriggerData]="{ section: section, trigger: trigger }"
                  (menuOpened)="focusSection()"
                  (keydown.escape)="trigger.closeMenu()"
                  [attr.aria-label]="section.category + ', ' + section.points + ' points. Show the fields in this section'"
                >
                  <span class="secs__name">{{ section.category }}</span>
                  <span class="secs__pts">{{ section.points }}</span>
                </button>
              </li>
            }
          </ul>
          <mat-menu #sectionMenu="matMenu" class="pop pop--drivers">
            <ng-template matMenuContent let-section="section" let-trigger="trigger">
              <!-- stopPropagation: a mat-menu closes on any click inside it,
                   and this is a list to read. Tab is kept from the menu too:
                   Material closes a menu on Tab, which would make every field
                   after the first unreachable by keyboard. -->
              <div
                class="pop__body"
                (click)="$event.stopPropagation()"
                (keydown.escape)="trigger.closeMenu()"
                (keydown.tab)="$event.stopPropagation()"
                (keydown.shift.tab)="$event.stopPropagation()"
              >
                <p class="pop__head" id="ad-sec-all">
                  {{ section.category }}
                  <span>{{ section.points }} points</span>
                </p>
                <ol class="drivers drivers--all" aria-labelledby="ad-sec-all" tabindex="0">
                  @for (row of section.rows; track row.parameter.id) {
                    <li [class.is-zero]="row.points === 0">
                      <button
                        class="text-btn"
                        type="button"
                        [attr.aria-label]="row.parameter.label + ': go to this field in the score-card'"
                        (click)="trigger.closeMenu(); jumpSoon(row)"
                      >{{ row.parameter.label }}</button>
                      @if (row.override) {
                        <ui-pill size="sm" tone="info">Override</ui-pill>
                      }
                      <span class="drivers__pts">
                        {{ row.points }}
                        @if (row.points === 0) {
                          <span class="pts__of">of {{ row.parameter.points }}</span>
                        }
                      </span>
                    </li>
                  }
                </ol>
              </div>
            </ng-template>
          </mat-menu>
        </div>
      </div>

      <mat-tab-group
        class="ad__tabs"
        [selectedIndex]="tabIndex()"
        (selectedIndexChange)="store.tab.set(TABS[$event])"
        [mat-stretch-tabs]="false"
        animationDuration="0"
        disablePagination
      >
        <!-- ------------------------------------------------- overview -->
        <mat-tab label="Overview">
          <div class="grid">
            <div class="grid__main">
              <section class="card" aria-labelledby="ad-edd">
                <h3 class="card__title" id="ad-edd">Next EDD checkpoints</h3>
                <div class="card__scroll">
                  <table class="tbl tbl--edd">
                    <colgroup>
                      <col style="width: 24%" />
                      <col style="width: 23%" />
                      <col style="width: 19%" />
                      <col />
                      <col style="width: 132px" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Checkpoint</th>
                        <th scope="col">Next threshold</th>
                        <th scope="col">Player position</th>
                        <th scope="col">Actions on crossing</th>
                        <th scope="col" class="act">Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (view of store.checkpointViews(); track view.checkpoint.id) {
                        <tr [id]="'score-checkpoint-' + view.checkpoint.id" [class.is-overridden]="view.checkpoint.override">
                          <th scope="row">
                            {{ view.checkpoint.measure }}
                            <span class="sub">{{ view.checkpoint.label }}</span>
                            <!-- The same line, in the same place, as an
                                 overridden field in the score-card below:
                                 one way of saying "an agent set this". -->
                            @if (view.checkpoint.override; as over) {
                              <span class="param__override">
                                Overridden for this player by {{ over.by }} on {{ over.at | stamp: 'date' }}.
                                Global setting: {{ view.checkpoint.threshold }}. {{ over.reason }}
                              </span>
                            }
                          </th>
                          <td>{{ view.threshold }}</td>
                          <td class="figures">{{ view.position }}</td>
                          <td>
                            @if (view.actions) {
                              {{ view.actions }}
                            } @else {
                              <span class="quiet">None</span>
                            }
                          </td>
                          <td class="act">
                            <span class="src">
                              <ui-pill size="sm" [tone]="view.checkpoint.override ? 'info' : 'neutral'">{{ view.checkpoint.override ? 'Override' : 'Global' }}</ui-pill>
                              <button
                                class="icon-btn"
                                type="button"
                                [attr.aria-label]="(view.checkpoint.override ? 'Edit override: ' : 'Edit: ') + view.checkpoint.measure + ' checkpoint'"
                                [matTooltip]="view.checkpoint.override ? 'Edit override' : 'Override for this player'"
                                (click)="store.checkpointTarget.set(view.checkpoint.id)"
                              >
                                <mat-icon fontSet="material-icons-outlined" aria-hidden="true">edit</mat-icon>
                              </button>
                            </span>
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              </section>

              <section class="card" aria-labelledby="ad-score">
                <h3 class="card__title" id="ad-score">Risk score-card</h3>
                <div class="card__scroll">
                  <table class="tbl tbl--score">
                    <colgroup>
                      <col />
                      <col style="width: 112px" />
                      <col style="width: 120px" />
                      <col style="width: 96px" />
                      <col style="width: 132px" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Risk parameter</th>
                        <th scope="col">Exit criteria</th>
                        <th scope="col">Risk</th>
                        <th scope="col" class="num">Points</th>
                        <th scope="col" class="act">Source</th>
                      </tr>
                    </thead>
                    @for (section of store.sections(); track section.category) {
                      <tbody>
                        <tr class="band">
                          <th scope="colgroup" colspan="3">{{ section.category }}</th>
                          <td class="num">{{ section.points }}</td>
                          <td></td>
                        </tr>
                        @for (row of section.rows; track row.parameter.id) {
                          <tr [id]="'score-' + row.parameter.id" [class.is-overridden]="row.override">
                            <th scope="row">
                              <span class="param">
                                <!-- The no-break space is load-bearing: it ties the
                                     icon to the last word, so a name that wraps
                                     takes the icon down with it and the icon is
                                     never left on a line of its own. -->
                                <span class="param__name">{{ row.parameter.label }}</span><span class="param__tail">&nbsp;<button
                                  class="info"
                                  type="button"
                                  [attr.aria-label]="'About ' + row.parameter.label"
                                  [matTooltip]="row.parameter.info"
                                  matTooltipPosition="above"
                                >
                                  <mat-icon fontSet="material-icons-outlined" aria-hidden="true">info</mat-icon>
                                </button></span>
                              </span>
                              @if (row.override; as override) {
                                <span class="param__override">
                                  Overridden to {{ override.points }} points {{ overrideSpan(row) }} by
                                  {{ override.by }}. System result: {{ row.met ? 'met' : 'not met' }}.
                                  {{ override.reason }}
                                </span>
                              }
                              <!-- An override that ran out. Without this the
                                   row is indistinguishable from one that was
                                   never overridden, and the points it now
                                   scores arrive with no explanation. -->
                              @if (row.ended; as ended) {
                                <span class="param__ended">
                                  Override ended {{ day(ended.at) }}. It set this to
                                  {{ ended.override.points }} points for {{ ended.override.days }} days, by
                                  {{ ended.override.by }}. Back on the system result.
                                </span>
                              }
                            </th>
                            <td class="exit">{{ row.parameter.exitDays ? row.parameter.exitDays + ' days' : 'None' }}</td>
                            <!-- Two words, always one of them (1 Dec 2026):
                                 a field that is adding points is High risk, one
                                 that is not is Low risk, whoever decided it. Who
                                 decided it is the Source column's job. -->
                            <td class="risk-cell">
                              <!-- rim: the EDD pill's ink (--danger-deep), as every other
                                   High risk pill on the page has. Without it the
                                   danger tone falls back to the brighter --danger. -->
                              <ui-pill size="sm" rim [tone]="row.points > 0 ? 'danger' : 'success'">{{ row.points > 0 ? 'High risk' : 'Low risk' }}</ui-pill>
                            </td>
                            <!-- A zero says what it is a zero OF: the field's
                                 worth is on the row, not behind a tooltip. -->
                            <td class="num">
                              <span class="pts" [class.pts--zero]="row.points === 0">{{ row.points }}</span>
                              @if (row.points === 0) {
                                <span class="pts__of">of {{ row.parameter.points }}</span>
                              }
                            </td>
                            <!-- Auto or Override, and the pencil beside it on
                                 every row. "Override" as a word waiting for a
                                 hover hid both facts: who set the row, and
                                 that it can be changed. -->
                            <td class="act">
                              <span class="src">
                                <ui-pill size="sm" [tone]="row.override ? 'info' : 'neutral'">{{ row.override ? 'Override' : 'Auto' }}</ui-pill>
                                <button
                                  class="icon-btn"
                                  type="button"
                                  [attr.aria-label]="(row.override ? 'Edit override: ' : 'Override: ') + row.parameter.label"
                                  [matTooltip]="row.override ? 'Edit override' : 'Override'"
                                  (click)="store.overrideTarget.set(row.parameter.id)"
                                >
                                  <mat-icon fontSet="material-icons-outlined" aria-hidden="true">edit</mat-icon>
                                </button>
                              </span>
                            </td>
                          </tr>
                        }
                      </tbody>
                    }
                    <tfoot>
                      <tr>
                        <th scope="row" colspan="3">
                          Total
                          <span class="foot__note">{{ scoring().met }} of {{ scoring().all }} fields are adding points</span>
                        </th>
                        <td class="num"><span class="sum">{{ store.total() | number }}</span><span class="pts__of">points</span></td>
                        <td class="act">
                          <ui-pill size="sm" rim [tone]="tone(store.band())">{{ store.band().label }}</ui-pill>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            </div>

            <aside class="grid__side">
              <section class="card" aria-labelledby="ad-latest">
                <h3 class="card__title" id="ad-latest">Latest AML events</h3>
                @if (store.latest().length) {
                  <ol class="events">
                    @for (event of store.latest(); track event.id) {
                      <li class="events__item">
                        <span class="events__what">{{ event.what }}</span>
                        @if (event.reason) {
                          <span class="events__why"><span class="sr-only">Reason: </span>{{ event.reason }}</span>
                        }
                        <span class="events__meta">{{ event.who }} · {{ event.at | stamp }}</span>
                      </li>
                    }
                  </ol>
                  <button class="text-btn text-btn--block" type="button" (click)="showAuditLog()">
                    View the full audit log
                  </button>
                } @else {
                  <p class="empty empty--side">
                    <span class="empty__title">No AML events yet</span>
                    Score changes, overrides and cases are listed here as they happen.
                  </p>
                }
              </section>
            </aside>
          </div>
        </mat-tab>

        <!-- -------------------------------------------- case archive -->
        <mat-tab [label]="'Case archive (' + store.archive().length + ')'">
          <section class="card card--tab" aria-label="Case archive">
            <!-- Empty or not, this is the table: the headers say what will be
                 listed, and the first closed case takes the row the message
                 was holding. -->
            <div class="card__scroll">
              <table class="tbl tbl--archive">
                <colgroup>
                  <col style="width: 148px" />
                  <col />
                  <col style="width: 148px" />
                  <col style="width: 120px" />
                  <col style="width: 124px" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Date opened</th>
                    <th scope="col">Opening trigger</th>
                    <th scope="col">Date closed</th>
                    <th scope="col">Severity</th>
                    <th scope="col"><span class="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  @if (!store.archive().length) {
                    <tr class="say">
                      <td colspan="5">
                        <div class="say__in">
                        <span class="empty__title">No closed AML cases</span>
                        <span class="say__more">Cases for this player appear here once they are resolved.</span>
                        </div>
                      </td>
                    </tr>
                    <!-- The quieter of the two: no closed cases is how most
                         players look, so two rows, not three. -->
                    <tr class="ghost" aria-hidden="true"><td><span class="ghost__bar" style="width: 64px"></span></td><td><span class="ghost__bar" style="width: 46%"></span></td><td><span class="ghost__bar" style="width: 64px"></span></td><td><span class="ghost__bar" style="width: 44px"></span></td><td><span class="ghost__bar" style="width: 0"></span></td></tr>
                    <tr class="ghost" aria-hidden="true"><td><span class="ghost__bar" style="width: 64px"></span></td><td><span class="ghost__bar" style="width: 32%"></span></td><td><span class="ghost__bar" style="width: 64px"></span></td><td><span class="ghost__bar" style="width: 52px"></span></td><td><span class="ghost__bar" style="width: 0"></span></td></tr>
                  }
                  @for (closed of store.archive(); track closed.id) {
                    <tr>
                      <td class="figures nowrap">{{ closed.opened | stamp: 'date' }}</td>
                      <td>{{ closed.trigger }}</td>
                      <td class="figures nowrap">{{ closed.closed | stamp: 'date' }}</td>
                      <td><ui-pill size="sm" [severity]="closed.severity">{{ closed.severity }}</ui-pill></td>
                      <td class="act">
                        <button
                          class="text-btn is-stub"
                          type="button"
                          aria-disabled="true"
                          matTooltip="Opening a closed case is not in this prototype"
                          [attr.aria-label]="'Open closed case #' + closed.id"
                        >
                          Open case
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        </mat-tab>

        <!-- ----------------------------------------------- audit log -->
        <mat-tab label="Audit log">
          <section class="card card--tab" aria-label="Audit log">
            <!--
              Keyword and dates are applied together, on Search or Enter
              (4 Dec 2026): the real log is queried, not filtered as you
              type. The keyword is a case-insensitive "contains" over the
              event, its reason and who did it.
            -->
            @if (store.log().length) {
              <form class="filters" role="search" aria-label="Filter the audit log" (submit)="searchLog($event, q.value)">
                <!-- A text field, not type="search": a search field grows its
                     own × in Chrome and Safari, which emptied the keyword
                     and left the table filtered by it. One way to clear,
                     the button beside Search, and it clears everything. -->
                <label class="filters__field filters__field--key">
                  <span class="filters__label">Keyword</span>
                  <input
                    #q
                    class="filters__input"
                    type="text"
                    enterkeyhint="search"
                    name="q"
                    autocomplete="off"
                    placeholder="Any part of the event, reason or name"
                    (input)="logDraft.set(q.value)"
                  />
                </label>
                <!--
                  Material's range picker (4 Dec 2026), not two browser date
                  fields: one field for both ends, the same calendar in every
                  browser, and dates written "04 Dec 2026" whatever language
                  the agent's browser is set to.
                -->
                <div class="filters__field filters__field--range" role="group" aria-labelledby="ad-log-range">
                  <span class="filters__label" id="ad-log-range">Date range</span>
                  <span class="filters__range" [class.is-invalid]="logRange.invalid && logRange.touched">
                    <mat-date-range-input [formGroup]="logRange" [rangePicker]="logPicker">
                      <input matStartDate formControlName="start" placeholder="From" aria-label="From date" [attr.aria-describedby]="logRange.invalid && logRange.touched ? 'ad-log-range-error' : null" />
                      <input matEndDate formControlName="end" placeholder="To" aria-label="To date" />
                    </mat-date-range-input>
                    <mat-datepicker-toggle [for]="logPicker" aria-label="Open the calendar"></mat-datepicker-toggle>
                    <mat-date-range-picker #logPicker [touchUi]="phone()"></mat-date-range-picker>
                  </span>
                </div>
                <button class="filters__go" mat-flat-button color="primary" type="submit">Search</button>
                @if (logFiltered() || logDraft() || logRange.value.start || logRange.value.end) {
                  <button class="text-btn filters__clear" type="button" (click)="clearLog(q)">Clear filters</button>
                }
                @if (logRange.invalid && logRange.touched) {
                  <p class="filters__error" id="ad-log-range-error" role="alert">
                    Enter dates day first, like 04 Dec 2026 or 04/12/2026, with From on or before To.
                  </p>
                }
              </form>
            }
            <div class="card__scroll">
              <table class="tbl tbl--audit">
                <colgroup>
                  <col style="width: 176px" />
                  <col />
                  <col style="width: 184px" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" [attr.aria-sort]="logOrder() === 'desc' ? 'descending' : 'ascending'">
                      <button
                        class="sort"
                        type="button"
                        [class.is-asc]="logOrder() === 'asc'"
                        (click)="flipLogOrder()"
                      >
                        When
                        <svg class="sort__arrow" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                          <path d="M6 2v8M2.5 6.5 6 10l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                      </button>
                    </th>
                    <th scope="col">What</th>
                    <th scope="col">Who</th>
                  </tr>
                </thead>
                <tbody>
                  @if (!store.log().length) {
                    <tr class="say">
                      <td colspan="3">
                        <div class="say__in">
                        <span class="empty__title">No AML events yet</span>
                        <span class="say__more">Score changes, overrides and cases are listed here as they happen.</span>
                        </div>
                      </td>
                    </tr>
                    <tr class="ghost" aria-hidden="true"><td><span class="ghost__bar" style="width: 104px"></span></td><td><span class="ghost__bar" style="width: 52%"></span></td><td><span class="ghost__bar" style="width: 72px"></span></td></tr>
                    <tr class="ghost" aria-hidden="true"><td><span class="ghost__bar" style="width: 104px"></span></td><td><span class="ghost__bar" style="width: 38%"></span></td><td><span class="ghost__bar" style="width: 96px"></span></td></tr>
                    <tr class="ghost" aria-hidden="true"><td><span class="ghost__bar" style="width: 104px"></span></td><td><span class="ghost__bar" style="width: 46%"></span></td><td><span class="ghost__bar" style="width: 64px"></span></td></tr>
                  }
                  @if (store.log().length && !matchedLog().length) {
                    <tr class="say">
                      <td colspan="3">
                        <div class="say__in">
                        <span class="empty__title">No events match</span>
                        <span class="say__more">Try a different keyword or a wider date range.</span>
                        </div>
                      </td>
                    </tr>
                  }
                  @for (event of shownLog(); track event.id) {
                    <tr>
                      <td class="when">{{ event.at | stamp }}</td>
                      <td class="what">
                        {{ event.what }}
                        @if (event.reason) {
                          <span class="sub audit__why"><span class="sr-only">Reason: </span>{{ event.reason }}</span>
                        }
                      </td>
                      <td class="who">{{ event.who }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <!-- A long-standing player has hundreds of these. Ten at a time,
                 newest first, and the count says how far down the list is. -->
            @if (store.log().length) {
            <p class="more">
              <span role="status">
                Showing {{ shownLog().length }} of {{ matchedLog().length }}
                @if (logFiltered()) {
                  matching {{ logSummary() }}. {{ store.log().length }} in the log.
                }
              </span>
              @if (logLeft(); as left) {
                <button class="text-btn" type="button" (click)="store.showMoreLog()">
                  Show {{ left < 10 ? left : 10 }} more
                </button>
              }
            </p>
            }
          </section>
        </mat-tab>
      </mat-tab-group>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
        color: var(--foreground-primary);
        font-size: 14px;
        line-height: 20px;
      }
      /**
       * Full width, at any window size: the page runs to the edge the widget
       * row and the player bar run to. A cap was tried (1280px) and left a
       * band of empty page down the right of a wide monitor, which read as
       * the dashboard not belonging to its own page.
       *
       * What a wide window must not do is pull things that are read together
       * apart, so the extra width is handed out, not shared evenly: the rail
       * takes some (320 to 400px), "What is adding points" stops at 520px so
       * a field name stays near its points, and the scale and the tables,
       * which read well long, take the rest.
       */
      .ad {
        --rail: clamp(320px, 25%, 400px);
        display: grid;
        gap: var(--lds-core-spacing-4, 16px);
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }

      /* ---- head ------------------------------------------------------- */
      .ad__head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--lds-core-spacing-2, 8px) var(--lds-core-spacing-4, 16px);
      }
      .ad__title {
        flex: 1;
        margin: 0;
        font-size: 20px;
        line-height: 30px;
        font-weight: 600;
      }
      .ad__doc {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border-radius: 2px;
        color: var(--link);
        font-weight: 600;
        text-decoration: none;
        transition: color 150ms ease-out;
      }
      /* 20px of text, 40px to hit. */
      .ad__doc {
        position: relative;
      }
      /* Nothing added on the right: the link ends on the page's own edge,
         and 4px of invisible hit area past it was 4px of sideways scroll on
         the whole page. */
      .ad__doc::before {
        content: '';
        position: absolute;
        inset: -10px 0 -10px -4px;
      }
      .ad__doc mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
      }
      @media (hover: hover) and (pointer: fine) {
        .ad__doc:hover {
          color: var(--link-hover);
          text-decoration: underline;
          text-underline-offset: 2px;
        }
      }
      /* The table's refresh button, measure for measure - see .cases__refresh
         in cases-table.component.ts for why each line is there. */
      .ad__refresh.mat-mdc-outlined-button {
        flex: none;
        align-self: center;
        width: 32px;
        height: 32px;
        min-width: 0;
        padding: 0;
        line-height: 32px;
      }
      .ad__refresh .mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
        margin: 0;
        flex-shrink: 0;
        transform: rotate(0deg);
      }
      /* 500ms, eased at both ends. At 200ms on a hard ease-out the glyph
         covered 215 of its 360 degrees in the first three frames: a flick,
         not a turn. A full turn is long travel, and it needs the time. */
      .ad__refresh.is-spinning .mat-icon {
        transform: rotate(360deg);
        transition: transform 500ms cubic-bezier(0.4, 0, 0.2, 1);
      }
      @media (prefers-reduced-motion: reduce) {
        .ad__refresh.is-spinning .mat-icon {
          transform: none;
          transition: none;
          animation: ad-refresh-pulse 200ms ease-out;
        }
      }
      @keyframes ad-refresh-pulse {
        50% {
          opacity: 0.4;
        }
      }
      /* ---- cards ------------------------------------------------------ */
      .card {
        border: 1px solid var(--line);
        border-radius: 12px;
        background: var(--panel);
        /* So a lit row follows the card's corners instead of squaring them. */
        overflow: hidden;
      }
      .eyebrow {
        margin: 0;
        font-size: 12px;
        line-height: 16px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--foreground-secondary);
      }

      /* ---- hero: how high, and why ------------------------------------- */
      /**
       * One height, whoever the player is.
       *
       * The card's height used to be its content's: two fields scoring made a
       * short card, five a tall one, and everything under it moved as an
       * agent went from one player to the next. Now the right half always
       * keeps room for five rows and the line that counts the rest, and the
       * left half pins its last two lines to the bottom - so both halves end
       * on one edge and the card is the same box for every player.
       */
      .hero {
        --driver-row: 32px;
        display: grid;
        /* Half and half until the summary reaches 520px, then the rating
           side takes whatever more there is. */
        grid-template-columns: minmax(0, 1fr) minmax(0, min(50%, 520px));
        gap: var(--lds-core-spacing-8, 32px);
        padding: var(--lds-core-spacing-5, 20px);
      }
      .risk,
      .why {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      /**
       * Colour where it measures something, and nowhere else (2 Dec 2026).
       *
       * For a day the rating half sat on a block of its own tint, with a
       * white pill and a coloured score on top: Liz's word for it was
       * "retro", and the white pill was not a pill the system has. The card
       * is the panel's white again, the pill is the ordinary pill, and the
       * score is ink. What stays coloured is the scale - every band in its
       * own colour - and the bars beside each section, because those are
       * the two things on the card that are measurements.
       */
      .why {
        padding-left: var(--lds-core-spacing-8, 32px);
        border-left: 1px solid var(--line);
      }
      /**
       * The scale wears on-light semantic tokens: a band at rest is its tone's
       * subdued rim colour (the pills' own rims), and filled it is the tone's
       * -strong background. The rest colours were the tone backgrounds for an
       * afternoon, at 1.1:1 on the card: stakeholders called the card grey
       * and dull, and the bar is where colour means something. High and Critical share a resting
       * colour; Critical fills two steps darker.
       */
      .hero {
        --low-rest: var(--border-success-subdued);
        --low-fill: var(--lds-color-background-success-strong);
        --medium-rest: var(--border-warning-subdued);
        /* amber-600, not the -strong amber-700. The amber ramp turns as it
           darkens: 200 is a yellow (hue 96) and 700 an orange-brown (hue 49),
           so the fill looked like another colour laid on the track. 600 is
           the lightest step that still makes 3:1 on the card (3.19), and it
           reads as amber. No semantic token carries it. */
        --medium-fill: var(--lds-color-palette-amber-600);
        --high-rest: var(--border-negative-subdued);
        --high-fill: var(--lds-color-background-negative-strong);
        /* One step deeper than High at rest too (red-300), so the last two
           bands are not one pink when the player is in neither. */
        --critical-rest: var(--lds-color-palette-red-300);
        /* Two steps darker than High, so the two most serious ratings are
           not one red. It is a pressed-state token doing a rating's job: a
           Critical token is owed to the Style Guide. */
        --critical-fill: var(--lds-color-background-negative-strong-pressed);
      }
      .hero[data-band='low'] {
        --strong: var(--low-fill);
      }
      .hero[data-band='medium'] {
        --strong: var(--medium-fill);
        /* The band's name is 12px text and needs 4.5:1: amber-600 is 3.19. */
        --strong-ink: var(--lds-color-background-warning-strong);
      }
      .hero[data-band='high'] {
        --strong: var(--high-fill);
      }
      .hero[data-band='critical'] {
        --strong: var(--critical-fill);
      }
      /* ---- the six sections ------------------------------------------- */
      .secs {
        margin: var(--lds-core-spacing-2, 8px) 0 0;
        padding: 0;
        list-style: none;
      }
      /* No rules between the rows. The hover ground is wider than the text
         column, so a rule the width of the text stopped 8px short of the
         ground at both ends and read as a broken border round it. */
      .secs__btn {
        display: grid;
        /* Name and points, nothing between (2 Dec 2026). A bar of the
           section's share of the total sat here; its track read as a maximum
           the scoring does not have, and it repeated the number beside it. */
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: var(--lds-core-spacing-3, 12px);
        /* The row's surface runs 8px past its text on both sides, so the
           hover ground has room around the words while the words stay on
           the card's own left edge. */
        width: calc(100% + 16px);
        /* 40px under a pointer, the phone's 44px under a thumb. */
        min-height: max(40px, var(--driver-row));
        margin: 0 -8px;
        padding: 0 8px;
        border: 0;
        border-radius: 6px;
        background: none;
        font: inherit;
        text-align: left;
        color: var(--foreground-primary);
        cursor: pointer;
        transition: background-color 150ms ease;
      }
      /* Ink, not link blue (2 Dec 2026). Six blue names in a column were the
         loudest thing on a card whose subject is the rating beside them, and
         a row that opens a list is a row, not a link: it lights under the
         pointer as the table rows below do. */
      .secs__name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .secs__pts {
        text-align: right;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      /* A section adding nothing is still listed - that it is zero is the
         information - but it does not compete with the ones that score. */
      .secs__btn.is-zero .secs__pts {
        font-weight: 400;
        color: var(--foreground-secondary);
      }
      .secs__btn:active,
      .secs__btn[aria-expanded='true'] {
        background: var(--surface-hover);
      }
      @media (hover: hover) and (pointer: fine) {
        .secs__btn:hover {
          background: var(--surface-hover);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .secs__btn {
          transition: none;
        }
      }
      .drivers li.is-zero .drivers__pts {
        font-weight: 400;
        color: var(--foreground-secondary);
      }
      .drivers__pts .pts__of {
        font-weight: 400;
      }
      .drivers {
        margin: var(--lds-core-spacing-2, 8px) 0 0;
        padding: 0;
        list-style: none;
      }
      .drivers li {
        display: flex;
        align-items: center;
        gap: var(--lds-core-spacing-2, 8px);
        padding: 6px 0;
        border-top: 1px solid var(--line);
      }
      .drivers li:first-child {
        border-top: 0;
      }
      /* Regular weight: five semibold links in a column were louder than the
         rating they explain. The colour and the hover are still the link's. */
      .drivers .text-btn {
        text-align: left;
        font-weight: 400;
      }
      /* The rows are 32px apart, so the hit area is exactly a row: any taller
         and one field's target would overlap the next. */
      .drivers .text-btn::before {
        inset: -6px -4px;
      }
      .drivers__pts {
        margin-left: auto;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      /* ---- every field adding points, opened over the card ---------------- */
      .pop__body {
        padding: 16px 0 8px;
        cursor: default;
      }
      .pop__head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 16px;
        margin: 0 0 4px;
        padding: 0 16px;
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        color: var(--foreground-primary);
      }
      .pop__head span {
        font-weight: 400;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      /* Ten rows, then it scrolls: a player with sixteen fields met must not
         open a panel taller than the window. */
      .drivers.drivers--all {
        min-height: 0;
        max-height: calc(var(--driver-row, 32px) * 10 + 9px);
        margin: 0;
        padding: 0 16px;
        overflow-y: auto;
        overscroll-behavior: contain;
        font-size: 14px;
        line-height: 20px;
      }
      .drivers--all:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: -2px;
      }
      .risk__head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 2px var(--lds-core-spacing-4, 16px);
      }
      .risk__updated {
        margin: 0;
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      .risk__top {
        display: flex;
        align-items: center;
        gap: var(--lds-core-spacing-4, 16px);
        margin-top: var(--lds-core-spacing-1, 4px);
      }
      .risk__score {
        font-size: 64px;
        line-height: 68px;
        font-weight: 600;
        letter-spacing: -0.03em;
        font-variant-numeric: tabular-nums;
      }
      .risk__side {
        display: grid;
        justify-items: start;
        gap: var(--lds-core-spacing-1, 4px);
        min-width: 0;
      }
      .risk__next,
      .risk__highest,
      .risk__foot {
        color: var(--foreground-secondary);
      }
      .risk__foot {
        /* Pinned to the bottom, so it shares an edge with the list beside it. */
        margin-top: auto;
        /* 10, not 16: with the caption above now under the scale, 16 made
           this half 10px taller than the list beside it. */
        padding-top: 10px;
        font-variant-numeric: tabular-nums;
      }
      .risk__standing,
      .risk__case {
        min-height: 20px;
        margin: 0;
      }
      /* The case line may wrap. Held to one line it ran 59px across the
         divider at a 1100px window when the case was locked to someone else;
         now "locked to ..." drops to a second line as one piece. Every
         separator on these lines is the same typed middle dot. */
      .risk__case {
        margin-top: 4px;
      }
      .case__lock {
        white-space: nowrap;
      }
      .risk__next,
      .risk__highest {
        font-variant-numeric: tabular-nums;
      }
      .risk__when {
        border-radius: 2px;
        cursor: default;
      }

      /**
       * Four segments to scale (2 Dec 2026): Low and Medium are 50 points
       * each and High is 100, so High is twice as wide and a point moves the
       * marker the same distance anywhere on the bar. Critical has no end to
       * draw, so it is a cap as wide as the narrowest band. The columns are
       * set on the element from the bands themselves.
       */
      .scale {
        margin-top: var(--lds-core-spacing-2, 8px);
      }
      .scale__track {
        position: relative;
        display: grid;
        gap: 4px;
      }
      /**
       * Every band in its own colour, all the time (1 Dec 2026): green,
       * amber, red, at rest in the rims' pale steps. The fill starts at 0
       * (2 Dec 2026): each band the score has passed is full in its own
       * strong colour, and the player's band is filled as far as the score
       * has got. One marker: the pale colour says where the bands are, the
       * strong colour says how far the player has come.
       */
      .scale__seg {
        position: relative;
        height: 8px;
        border-radius: 4px;
        overflow: hidden;
      }
      .scale__seg[data-band='low'] {
        background: var(--low-rest);
      }
      .scale__seg[data-band='medium'] {
        background: var(--medium-rest);
      }
      .scale__seg[data-band='high'] {
        background: var(--high-rest);
      }
      .scale__seg[data-band='critical'] {
        background: var(--critical-rest);
      }
      .scale__fill {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        transform-origin: left center;
        transition: transform 240ms cubic-bezier(0.77, 0, 0.175, 1);
      }
      /* A band ahead of the score is scaled to nothing, so its colour only
         shows once the score reaches it. */
      .scale__seg[data-band='low'] .scale__fill {
        background: var(--low-fill);
      }
      .scale__seg[data-band='medium'] .scale__fill {
        background: var(--medium-fill);
      }
      .scale__seg[data-band='high'] .scale__fill {
        background: var(--high-fill);
      }
      .scale__seg[data-band='critical'] .scale__fill {
        background: var(--critical-fill);
      }
      /**
       * The rail is the track's own box, moved along it. The segments share
       * the track less its 4px gaps (--g of them); --f is how much of that
       * the score has covered, and --i is how many gaps it has crossed - so
       * the marker lands on the end of the fill to the pixel, and slides
       * across a gap when the rating changes rather than jumping it.
       *
       * Clamped a radius in from both ends, so at 0 points it sits on the
       * start of the bar instead of hanging off it.
       */
      .scale__rail {
        position: absolute;
        inset: 0;
        pointer-events: none;
        transform: translateX(
          clamp(8px, calc(var(--f) * (100% - var(--g) * 4px) + var(--i) * 4px), calc(100% - 8px))
        );
        transition: transform 240ms cubic-bezier(0.77, 0, 0.175, 1);
      }
      /**
       * A solid dot in the band's colour, cut out of the bar by a ring of the
       * card's own white, with a soft shadow under it. The ring is what makes
       * it sit ON the bar: without it a red dot on a red fill is only a bump.
       */
      .scale__marker {
        position: absolute;
        left: 0;
        top: 50%;
        width: 16px;
        height: 16px;
        margin: -8px 0 0 -8px;
        border-radius: 50%;
        background: var(--foreground-primary);
        box-shadow:
          0 0 0 2.5px var(--panel),
          0 1px 3px 2px rgba(24, 24, 27, 0.16);
        transition: opacity 150ms ease-out;
      }
      /* Critical has no end, so its marker rests on the end of the bar: at
         the top of the scale or past it. It was hidden until 2 Dec 2026, and
         a marker missing from the most serious rating read as a fault. */
      .scale__marker {
        background: var(--strong);
      }
      @media (prefers-reduced-motion: reduce) {
        .scale__rail,
        .scale__fill,
        .scale__marker {
          transition: none;
        }
      }
      .scale__legend {
        display: grid;
        column-gap: 4px;
        margin-top: var(--lds-core-spacing-2, 8px);
      }
      /* Name and range share the legend's two rows, so where a narrow band
         wraps its name ("Medium risk" on a phone) the four ranges still sit
         on one line. */
      .scale__key {
        display: grid;
        grid-row: span 2;
        grid-template-rows: subgrid;
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }
      /* The player's band is named in its own colour: with the score in ink,
         this and the bar above it are where the rating's colour lives. */
      .scale__key.is-current {
        color: var(--strong-ink, var(--strong));
      }
      .scale__name {
        font-weight: 600;
      }
      .scale__range {
        font-variant-numeric: tabular-nums;
      }

      /* ---- tabs ------------------------------------------------------- */
      .ad__tabs {
        --mat-tab-header-divider-height: 1px;
      }

      .grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr) var(--rail);
        align-items: start;
        gap: var(--lds-core-spacing-4, 16px);
        padding-top: var(--lds-core-spacing-4, 16px);
      }
      .grid__main {
        display: grid;
        gap: var(--lds-core-spacing-4, 16px);
        min-width: 0;
      }
      .card--tab {
        margin-top: var(--lds-core-spacing-4, 16px);
      }
      .card__title {
        flex: 1;
        margin: 0;
        padding: var(--lds-core-spacing-4, 16px) var(--lds-core-spacing-5, 20px)
          var(--lds-core-spacing-3, 12px);
        font-size: 16px;
        line-height: 24px;
        font-weight: 600;
      }
      .sum {
        color: var(--foreground-primary);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      /* A table too wide for its card scrolls inside the card, not the page. */
      .card__scroll {
        overflow-x: auto;
      }

      /* ---- tables -----------------------------------------------------
       *
       * One table, four uses. What makes it read as one:
       *
       *   fixed columns   widths come from a colgroup, not from the content,
       *                   so a row gaining an override note or a longer event
       *                   cannot push the columns beside it around.
       *   one rhythm      every row is 12px + a 20px line + 12px = 44px, and a
       *                   pill or a number sits on that same 20px line.
       *   lines between   a hairline separates two rows. Nothing is drawn
       *                   above the first or below the last - the card's own
       *                   edge is already there, and a second line against it
       *                   was the doubled border on the two tab tables.
       *   quiet header    small, secondary, no fill: it labels the columns
       *                   and then gets out of the way of the rows.
       */
      .tbl {
        width: 100%;
        table-layout: fixed;
        border-collapse: collapse;
      }
      .tbl th,
      .tbl td {
        padding: var(--lds-core-spacing-3, 12px);
        text-align: left;
        vertical-align: top;
        font-weight: 400;
        overflow-wrap: anywhere;
      }
      .tbl th:first-child,
      .tbl td:first-child {
        padding-left: var(--lds-core-spacing-5, 20px);
      }
      .tbl th:last-child,
      .tbl td:last-child {
        padding-right: var(--lds-core-spacing-5, 20px);
      }
      .tbl thead th {
        padding-top: var(--lds-core-spacing-2, 8px);
        padding-bottom: var(--lds-core-spacing-2, 8px);
        border-bottom: 1px solid var(--line);
        font-size: 12px;
        line-height: 16px;
        font-weight: 600;
        color: var(--foreground-secondary);
        white-space: nowrap;
      }
      /* A table that opens its card has no title above it, so its header
         takes the title's top padding instead of crowding the corner. */
      .card--tab .tbl thead th {
        padding-top: var(--lds-core-spacing-3, 12px);
        padding-bottom: var(--lds-core-spacing-3, 12px);
      }
      .tbl tbody tr:not(:first-child) > * {
        border-top: 1px solid var(--line);
      }
      .tbl tbody td {
        transition: background-color 100ms ease;
      }
      .tbl tbody th {
        transition: background-color 100ms ease;
      }
      .tbl .num {
        text-align: right;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .tbl .act {
        text-align: right;
        white-space: nowrap;
      }
      /* Who set the row, and the way to change it: a chip and a pencil, the
         same pair on a checkpoint and on a score-card field. */
      .src {
        display: inline-flex;
        align-items: center;
        gap: var(--lds-core-spacing-1, 4px);
        vertical-align: top;
      }
      .events__why,
      .audit__why {
        color: var(--foreground-secondary);
      }
      .events__why {
        font-size: 12px;
        line-height: 16px;
      }
      .nowrap {
        white-space: nowrap;
      }
      /* The second line of a cell: what set this belongs to, under what it is. */
      .sub {
        display: block;
        font-size: 12px;
        line-height: 16px;
        font-weight: 400;
        color: var(--foreground-secondary);
      }
      .tbl--edd .param__override {
        font-weight: 400;
      }
      .tbl--edd tbody th {
        font-weight: 600;
      }
      .case__create {
        margin-left: var(--lds-core-spacing-2, 8px);
      }
      .empty {
        display: grid;
        gap: 2px;
        margin: 0;
        padding: var(--lds-core-spacing-8, 32px) var(--lds-core-spacing-5, 20px);
        color: var(--foreground-secondary);
        text-align: center;
      }
      /* In the rail the card is narrow and already titled, so the empty state
         is left-aligned under the title rather than centred in a void. */
      .empty--side {
        padding: 0 var(--lds-core-spacing-5, 20px) var(--lds-core-spacing-4, 16px);
        text-align: left;
      }
      .empty__title {
        font-weight: 600;
        color: var(--foreground-primary);
      }
      /**
       * An empty table is still the table.
       *
       * The headers stay, the message takes the first row on the first
       * column's gutter, and under it the rows that are not there yet are
       * drawn as bars in the line colour, each fainter than the last. So the
       * card keeps the shape of a short filled table, and says what it is
       * waiting for by showing it. Nothing here moves: the one moment that
       * does is the first real row arriving, which is washed (see onFirst).
       */
      .tbl .say td {
        color: var(--foreground-secondary);
      }
      /* On a phone the table is wider than its card and scrolls sideways.
         The message is held to the card's width and stays put, so it is
         read whole and never has to be scrolled to. */
      .card--tab .card__scroll {
        container-type: inline-size;
      }
      .say__in {
        position: sticky;
        left: var(--lds-core-spacing-5, 20px);
        width: fit-content;
        max-width: calc(100cqi - 2 * var(--lds-core-spacing-5, 20px));
      }
      .say__more {
        margin-left: var(--lds-core-spacing-2, 8px);
      }
      .tbl .ghost {
        pointer-events: none;
        user-select: none;
      }
      .tbl .ghost:nth-child(2) {
        opacity: 0.8;
      }
      .tbl .ghost:nth-child(3) {
        opacity: 0.5;
      }
      .tbl .ghost:nth-child(4) {
        opacity: 0.25;
      }
      /* 8px in a 20px line, so a ghost row is exactly a real row's height. */
      .ghost__bar {
        display: block;
        max-width: 100%;
        height: 8px;
        margin: 6px 0;
        border-radius: 4px;
        background: var(--line);
      }
      .more {
        display: flex;
        align-items: center;
        gap: var(--lds-core-spacing-4, 16px);
        margin: 0;
        padding: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-5, 20px);
        border-top: 1px solid var(--line);
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }
      /**
       * Drawn, focusable and named, but not built: the ticket asks for no
       * edit modal, and the prototype has one case to open. It says so on
       * hover and focus rather than doing nothing in silence.
       */
      .is-stub {
        color: var(--foreground-secondary);
        cursor: not-allowed;
      }
      .quiet {
        color: var(--foreground-secondary);
      }
      .figures,
      .when {
        font-variant-numeric: tabular-nums;
      }
      /* The time an event happened is the index, not the news. */
      .when {
        color: var(--foreground-secondary);
        white-space: nowrap;
      }

      /* Narrow cards scroll their table sideways; these are the widths below
         which a column would stop being readable. */
      .tbl--edd {
        min-width: 680px;
      }
      .tbl--score {
        min-width: 660px;
      }
      /* 700, not 620: the fixed columns take 540, and 80px left the trigger
         narrower than its own header. */
      .tbl--archive {
        min-width: 700px;
      }
      .tbl--audit {
        min-width: 560px;
      }

      /* ---- audit log: filters and sort -------------------------------- */
      .filters {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        gap: var(--lds-core-spacing-3, 12px);
        padding: var(--lds-core-spacing-4, 16px) var(--lds-core-spacing-5, 20px);
        border-bottom: 1px solid var(--line);
      }
      .filters__field {
        display: grid;
        gap: var(--lds-core-spacing-1, 4px);
        min-width: 0;
      }
      .filters__field--key {
        flex: 1 1 240px;
        max-width: 360px;
      }
      .filters__label {
        font-size: 12px;
        line-height: 16px;
        font-weight: 600;
        color: var(--foreground-secondary);
      }
      .filters__input {
        width: 100%;
        /* 36px, the app's one height for a single-line field (the dialogs'
           days field is the same). It was 32 to match the Search button. */
        height: 36px;
        box-sizing: border-box;
        padding: 0 var(--lds-core-spacing-3, 12px);
        border: 1px solid var(--line-strong);
        border-radius: 4px;
        background: var(--panel);
        font: inherit;
        font-size: 14px;
        line-height: 20px;
        color: var(--foreground-primary);
        font-variant-numeric: tabular-nums;
      }
      .filters__input::placeholder {
        color: var(--foreground-secondary);
      }
      /* The range field: the same box as the keyword field, holding
         Material's two inputs and its calendar button. The inner measures
         are in styles.scss, where they can reach inside Material's markup. */
      .filters__field--range {
        flex: 0 1 280px;
      }
      .filters__range {
        display: flex;
        align-items: center;
        height: 36px;
        box-sizing: border-box;
        padding: 0 1px 0 0;
        border: 1px solid var(--line-strong);
        border-radius: 4px;
        background: var(--panel);
        font-size: 14px;
        line-height: 20px;
        font-variant-numeric: tabular-nums;
      }
      .filters__range:has(input:focus-visible) {
        outline: 2px solid var(--primary);
        outline-offset: -1px;
        border-color: var(--primary);
      }
      .filters__range.is-invalid {
        border-color: var(--danger);
      }
      /* Material hangs the calendar off this element, so it fills the
         field top to bottom and from its left edge. When it was only the
         20px line of text inside the box, the calendar opened 8px over
         the field and 12px in from its edge. */
      .filters__range mat-date-range-input {
        flex: 1 1 auto;
        min-width: 0;
        align-self: stretch;
        display: flex;
        align-items: center;
        padding-left: var(--lds-core-spacing-3, 12px);
      }
      .filters__error {
        flex: 1 0 100%;
        margin: 0;
        font-size: 12px;
        line-height: 16px;
        color: var(--danger);
      }
      .filters__input:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: -1px;
        border-color: var(--primary);
      }
      /* Search keeps the app's 32px button and is centred on the 36px
         fields: 2px clear below it, since the row is aligned to its foot.
         Clear filters is centred on the same line. */
      .filters__go {
        margin-bottom: 2px;
      }
      .filters__clear {
        align-self: flex-end;
        height: 36px;
      }
      /* iOS zooms the page on focus into any field set under 16px. */
      @media (pointer: coarse) {
        .filters__input,
        .filters__range {
          font-size: 16px;
        }
      }
      /* The column header that sorts. It keeps the header's own type; the
         arrow points the way the dates run and turns when they are flipped. */
      .sort {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: var(--lds-core-spacing-1, 4px);
        padding: 0;
        border: 0;
        border-radius: 2px;
        background: none;
        font: inherit;
        color: inherit;
        cursor: pointer;
        transition: color 150ms ease-out;
      }
      .sort::before {
        content: '';
        position: absolute;
        /* 16px of type and 14 either side: a 44px target. */
        inset: -14px -8px;
      }
      .sort__arrow {
        flex: none;
        transition: transform 150ms ease-out;
      }
      .sort.is-asc .sort__arrow {
        transform: rotate(180deg);
      }
      @media (hover: hover) and (pointer: fine) {
        .sort:hover {
          color: var(--foreground-primary);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .sort__arrow {
          transition: none;
        }
      }

      /* The section band, as in the case modal: --background-tertiary, the
         field label's size, uppercase. It is a heading, not a row, so it
         carries no separator and does not answer to the pointer. */
      .tbl--score .band th,
      .tbl--score .band td {
        padding-top: var(--lds-core-spacing-2, 8px);
        padding-bottom: var(--lds-core-spacing-2, 8px);
        border-top: 0;
        background: var(--background-tertiary);
        font-size: 14px;
        line-height: 20px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }
      .tbl--score .band td.num {
        letter-spacing: 0;
      }
      .tbl--score .band + tr > * {
        border-top: 0;
      }
      /**
       * The name and its (i) are one run of text, so they share a line.
       *
       * As a flex row the icon was pinned to the first line: on a name that
       * wrapped to two it sat up at the top right, level with nothing. In
       * the text flow it follows the last word, and because the button is
       * exactly one line tall (20px on a 20px line) and aligned to the line
       * box, its centre is the line's centre on every row.
       */
      .param {
        display: block;
      }
      /* The boxes were already centred on each other; the ink was not. The
         name's box is centred on ascender-to-descender, and its letters sit
         in the lower part of that, so a circle centred on the box rode about
         a pixel high of the words. One pixel down puts it on them. The whole
         button moves, so the hover disc stays round the glyph. */
      .param .info {
        vertical-align: top;
        top: 1px;
      }
      /* No break inside the tail, and none before it: its no-break space
         glues it to the name's last word. */
      .param__tail {
        white-space: nowrap;
      }
      .param__ended,
      .param__override {
        display: block;
        margin-top: 2px;
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }
      .pts {
        font-weight: 600;
      }
      .pts--zero {
        font-weight: 400;
        color: var(--foreground-secondary);
      }
      .pts__of {
        margin-left: 4px;
        font-size: 12px;
        color: var(--foreground-secondary);
      }
      /* The same hairline as every other row. The total is set apart by its
         weight, not by a heavier rule: a darker line here was the one border
         in the card that did not match the rest. */
      .tbl tfoot th,
      .tbl tfoot td {
        border-top: 1px solid var(--line);
        font-weight: 600;
      }
      /**
       * The score-card's last row is its answer, so it is built as one.
       *
       * It closes the table on the section bands' own surface: the bands
       * open each group with its subtotal, and this is the same kind of row
       * doing the same job for the whole card. The figure is a step larger
       * than a row's and carries its unit, the note says how many fields
       * the sum is made of, and everything sits on one centre line so the
       * larger figure does not push the label and the pill off it.
       */
      .tbl--score tfoot th,
      .tbl--score tfoot td {
        padding-top: var(--lds-core-spacing-4, 16px);
        padding-bottom: var(--lds-core-spacing-4, 16px);
        background: var(--background-tertiary);
        vertical-align: middle;
      }
      .tbl--score tfoot .sum {
        font-size: 16px;
        line-height: 24px;
      }
      .foot__note {
        margin-left: var(--lds-core-spacing-2, 8px);
        font-weight: 400;
        color: var(--foreground-secondary);
        font-variant-numeric: tabular-nums;
      }

      /**
       * With a mouse: the row under the pointer lights, and Override - the
       * same word on twenty-three rows - waits until its row is the one being
       * looked at. An existing override keeps its "Edit override" in view,
       * because that row has something to say.
       *
       * Never hover ALONE: keyboard focus inside the row shows it too, and on
       * a touch screen nothing is ever hidden.
       */
      @media (hover: hover) and (pointer: fine) {
        .tbl tbody tr:not(.band):not(.say):not(.ghost):hover > * {
          background: var(--surface-hover);
        }
        .tbl .reveal {
          opacity: 0;
          transition: opacity 100ms ease;
        }
        .tbl tr:hover .reveal,
        .tbl tr:focus-within .reveal,
        .tbl tr.is-overridden .reveal {
          opacity: 1;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .tbl tbody td,
        .tbl tbody th,
        .tbl .reveal {
          transition: none;
        }
      }

      /* ---- small controls -------------------------------------------- */
      .info,
      .icon-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--foreground-secondary);
        transition:
          background-color 150ms ease-out,
          color 150ms ease-out;
      }
      .info {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        cursor: help;
      }
      .icon-btn {
        width: 32px;
        height: 32px;
        margin: -6px 0;
        border-radius: 8px;
        cursor: pointer;
      }
      /* 20px and 32px to look at, 40px to hit. */
      .info::before,
      .icon-btn::before {
        content: '';
        position: absolute;
        inset: -10px;
      }
      .icon-btn::before {
        inset: -4px;
      }
      .info mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
        line-height: 16px;
      }
      .icon-btn mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
        line-height: 18px;
      }
      .text-btn {
        position: relative;
        padding: 0;
        border: 0;
        border-radius: 2px;
        background: none;
        color: var(--link);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        transition: color 150ms ease-out;
      }
      .text-btn::before {
        content: '';
        position: absolute;
        inset: -8px -4px;
      }
      .text-btn--block {
        margin: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-5, 20px)
          var(--lds-core-spacing-4, 16px);
      }
      .icon-btn:not(.is-stub):active,
      .text-btn:not(.is-stub):active {
        transform: scale(0.97);
      }
      @media (hover: hover) and (pointer: fine) {
        .info:hover,
        .icon-btn:hover {
          background: var(--colors-alpha-alpha-soft-hover, rgba(0, 0, 0, 0.06));
          color: var(--foreground-primary);
        }
        .text-btn:not(.is-stub):hover {
          color: var(--link-hover);
          text-decoration: underline;
          text-underline-offset: 2px;
        }
      }

      /* ---- latest events ---------------------------------------------- */
      .events {
        display: grid;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .events__item {
        display: grid;
        gap: 2px;
        padding: var(--lds-core-spacing-2, 8px) var(--lds-core-spacing-5, 20px);
        border-top: 1px solid var(--line);
      }
      .events__meta {
        font-size: 12px;
        line-height: 16px;
        color: var(--foreground-secondary);
      }

      /* ---- touch: every target reaches 44px ---------------------------- */
      @media (pointer: coarse) {
        .text-btn::before,
        .drivers .text-btn::before {
          inset: -12px -4px;
        }
        .info::before,
        .ad__doc::before {
          inset: -12px 0 -12px -12px;
        }
        .icon-btn::before {
          inset: -6px;
        }
        /* 44px rows, so two fields' targets meet and never overlap. */
        .hero {
          --driver-row: 44px;
        }
        .drivers li {
          padding-top: 12px;
          padding-bottom: 12px;
        }
      }

      /* ---- narrower --------------------------------------------------- */
      /* 1320, not 1280: beside a 320px rail the main column needs 680px for
         the checkpoints table, and between 1280 and 1320 it had 648, so both
         tables scrolled sideways inside their cards on a common laptop. */
      @media (max-width: 1319.98px) {
        .grid {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      @media (max-width: 899.98px) {
        .hero {
          grid-template-columns: minmax(0, 1fr);
          gap: var(--lds-core-spacing-5, 20px);
        }
        .why {
          padding: var(--lds-core-spacing-4, 16px) 0 0;
          border-left: 0;
          border-top: 1px solid var(--line);
        }
        /* Stacked, the two halves no longer share an edge to hold, and a
           phone has no room to keep empty rows: the card fits its content. */
        .drivers,
        .why__none {
          min-height: 0;
        }
        .why::after {
          display: none;
        }
        .risk__standing,
        .risk__case {
          flex-wrap: wrap;
          gap: 0 var(--lds-core-spacing-4, 16px);
          white-space: normal;
        }
      }
      /**
       * Phone: the score-card stops being a table to look at. Scrolled
       * sideways, its Override column - the row's one action - was off screen.
       * Each row stacks instead: the field, then its result and points, then
       * its exit criteria and the action.
       */
      @media (max-width: 719.98px) {
        /* One 16px gutter on a phone, everywhere: every card edge that was
           20px at desktop. */
        .hero,
        .card__title,
        .empty,
        .empty--side,
        .more,
        .filters,
        .events__item {
          padding-left: var(--lds-core-spacing-4, 16px);
          padding-right: var(--lds-core-spacing-4, 16px);
        }
        .tbl th:first-child,
        .tbl td:first-child {
          padding-left: var(--lds-core-spacing-4, 16px);
        }
        .tbl th:last-child,
        .tbl td:last-child {
          padding-right: var(--lds-core-spacing-4, 16px);
        }
        /* Keyword on its own line, the two dates side by side (one above
           the other on the narrowest phones), then Search. */
        .filters__field--key {
          flex-basis: 100%;
          max-width: none;
        }
        .filters__field--range {
          flex: 1 0 100%;
        }
        /* Search takes the last line; Clear sits beside it when it is there. */
        .filters__go {
          flex: 1 1 auto;
          margin-bottom: 0;
        }
        .filters__input,
        .filters__range,
        .filters__clear {
          height: 48px;
        }
        .filters__input,
        .filters__range {
          font-size: 16px;
        }
        /**
         * The audit log on a phone: one block per event, not a 560px table
         * scrolled sideways with Who off the edge. The event and its reason
         * lead; who did it and when sit on a quiet line underneath. The
         * header keeps only When, because that is the sort button.
         */
        .tbl--audit {
          display: block;
          min-width: 0;
        }
        .tbl--audit colgroup {
          display: none;
        }
        .tbl--audit thead,
        .tbl--audit tbody {
          display: block;
        }
        .tbl--audit thead tr {
          display: block;
          padding: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-4, 16px);
          border-bottom: 1px solid var(--line);
        }
        .tbl--audit thead th:not(:first-child) {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
        .tbl--audit tbody tr:not(.say) {
          display: grid;
          grid-template-columns: auto minmax(0, 1fr);
          gap: 4px;
          padding: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-4, 16px);
        }
        .tbl--audit tbody tr:not(.say):not(:first-child) {
          border-top: 1px solid var(--line);
        }
        .tbl--audit thead th,
        .tbl--audit tbody tr:not(.say) > td {
          display: block;
          padding: 0 !important;
          border: 0 !important;
        }
        .tbl--audit tbody tr:not(.say) > td:nth-child(2) {
          grid-row: 1;
          grid-column: 1 / -1;
        }
        .tbl--audit tbody tr:not(.say) > td:nth-child(1),
        .tbl--audit tbody tr:not(.say) > td:nth-child(3) {
          grid-row: 2;
          font-size: 12px;
          line-height: 16px;
          color: var(--foreground-secondary);
        }
        .tbl--audit tbody tr:not(.say) > td:nth-child(3) {
          grid-column: 1;
        }
        .tbl--audit tbody tr:not(.say) > td:nth-child(1) {
          grid-column: 2;
        }
        /* "Liz Fernandez · 04 Dec 2026, 11:17": the dot the other lines use. */
        .tbl--audit tbody tr:not(.say):not(.ghost) > td:nth-child(1)::before {
          content: '· ';
        }
        .tbl--score {
          display: block;
          min-width: 0;
        }
        .tbl--score colgroup {
          display: none;
        }
        .tbl--score thead {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
        .tbl--score tbody,
        .tbl--score tfoot {
          display: block;
        }
        .tbl--score tr {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 4px var(--lds-core-spacing-3, 12px);
          align-items: center;
          padding: var(--lds-core-spacing-3, 12px) var(--lds-core-spacing-4, 16px);
        }
        .tbl--score tbody tr:not(:first-child) {
          border-top: 1px solid var(--line);
        }
        .tbl--score tr > * {
          display: block;
          padding: 0 !important;
          border: 0 !important;
          background: none !important;
        }
        .tbl--score tbody tr:not(.band) > th {
          grid-column: 1 / -1;
        }
        .tbl--score .exit {
          grid-row: 3;
          color: var(--foreground-secondary);
        }
        .tbl--score .exit::before {
          content: 'Exit criteria: ';
        }
        .tbl--score .band {
          border-top: 0 !important;
          background: var(--background-tertiary);
        }
        .tbl--score .band > td:last-child {
          display: none;
        }
        /* Stacked, the cells no longer tile the row, so the row carries
           the surface itself. */
        .tbl--score tfoot tr {
          border-top: 1px solid var(--line);
          background: var(--background-tertiary);
        }
        .tbl--score tfoot .act {
          grid-column: 1 / -1;
          text-align: left;
        }
        .tbl--score .reveal {
          opacity: 1;
        }
        .ad__title {
          flex-basis: 100%;
        }
        /* Title on its own line; the link starts the next and the button
           ends it. */
        .ad__refresh.mat-mdc-outlined-button {
          margin-left: auto;
        }
      }
    `,
  ],
})
export class AmlDashboardComponent {
  /**
   * The dashboard is its own scroller (see .stage__page). What scrolls off
   * its top fades over a length that grows with the first 16px of scroll,
   * so an unscrolled page is not dimmed and the fade never appears at once.
   */
  @HostListener('scroll', ['$event.target'])
  onScroll(scroller: HTMLElement): void {
    scroller.style.setProperty('--fade', Math.min(scroller.scrollTop, 16) + 'px');
  }

  readonly store = inject(AmlDashboardStore);
  readonly cases = inject(CaseStore);
  readonly ws = inject(WorkspaceStore);

  /** Placeholder: the Confluence space for the AML framework. */
  readonly DOCS_URL = 'https://lottomart.atlassian.net/wiki/spaces/AML/overview';
  readonly TABS = TABS;

  /** Drives the Refresh glyph's turn, as on the cases table. */
  readonly spinning = signal(false);
  /** Spoken, not shown: the turn is the sighted confirmation. */
  readonly refreshed = signal('');
  private spinTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Re-reads the store. In the prototype there is nothing new to fetch, so
   * what changes is the relative times ("Updated 4 days ago"), which are
   * worked out again on the render this causes. Timer, not transitionend,
   * as on the cases table: reduced motion has no transition to end.
   */
  refresh(): void {
    this.refreshed.set('');
    requestAnimationFrame(() => this.refreshed.set('Dashboard refreshed'));
    // A press during a turn lets the turn finish. Restarting it snapped the
    // glyph back to upright mid-spin, which is the jump that looked broken.
    if (this.spinning()) return;
    this.spinning.set(true);
    this.spinTimer = setTimeout(() => this.spinning.set(false), 500);
  }
  /**
   * The snippet's link changes tab, and the button that was pressed goes with
   * the tab it lived in - so focus goes to the tab that was opened, not back
   * to the top of the page.
   */
  showAuditLog(): void {
    this.store.tab.set('audit');
    setTimeout(() =>
      document.querySelector<HTMLElement>('aml-dashboard [role="tab"][aria-selected="true"]')?.focus(),
    );
  }

  /**
   * A case that is on the page and not resolved. Presence matters as well as
   * status: a player who has never had a case has no AML widget at all.
   */
  readonly hasActiveCase = computed(() => this.ws.isPresent('aml') && !this.cases.isResolved());

  /** How many fields are adding points, for the score-card's foot. */
  readonly scoring = computed(() => {
    const rows = this.store.sections().flatMap((section) => section.rows);
    return { met: rows.filter((row) => row.points > 0).length, all: rows.length };
  });

  readonly tabIndex = computed(() => TABS.indexOf(this.store.tab()));

  /**
   * How wide each band is drawn, in points. A band with a range is as wide
   * as its range; Critical has no end, so it is a cap the width of the
   * narrowest band (50 points), and fills over those 50: 200 is the start
   * of the cap and 250 or more is full (4 Dec 2026).
   */
  private readonly weights = (() => {
    const spans = this.store.bands.map((band) => (band.end === null ? null : band.end + 1 - band.start));
    const cap = Math.min(...spans.filter((span): span is number => span !== null));
    return spans.map((span) => span ?? cap);
  })();

  /** The same columns for the bar and the legend under it. */
  readonly columns = this.weights.map((weight) => `minmax(0, ${weight}fr)`).join(' ');

  /**
   * Where the score stands on the gauge: which band, how far through it
   * (0 to 1), and how far along the whole bar (0 to 1, gaps aside).
   */
  readonly position = computed(() => {
    const band = this.store.band();
    // A band with no upper limit is measured against its cap: the first 50
    // points of Critical move the marker, and past that it rests on the end.
    const index = this.store.bands.indexOf(band);
    const span = band.end === null ? this.weights[index] : band.end + 1 - band.start;
    const through = Math.min(1, Math.max(0, (this.store.total() - band.start) / span));
    const all = this.weights.reduce((sum, weight) => sum + weight, 0);
    const before = this.weights.slice(0, index).reduce((sum, weight) => sum + weight, 0);
    return { index, through, along: (before + through * this.weights[index]) / all };
  });

  /** How full a segment is: every band passed is full, every band ahead empty. */
  fill(index: number): number {
    const at = this.position();
    return index < at.index ? 1 : index === at.index ? at.through : 0;
  }

  /* ---- audit log: order and filters ---------------------------------- */

  /** Newest first unless the When header is pressed. */
  readonly logOrder = signal<'desc' | 'asc'>('desc');
  /** What Search last applied. Dates are yyyy-mm-dd. */
  readonly logQuery = signal({ q: '', from: '', to: '' });
  readonly logFiltered = computed(() => {
    const query = this.logQuery();
    return !!(query.q || query.from || query.to);
  });
  /** What is typed in the keyword field and not yet searched: Clear answers to it too. */
  readonly logDraft = signal('');
  /** The range picker's two ends. Applied, like the keyword, on Search. */
  readonly logRange = new FormGroup({
    start: new FormControl<Date | null>(null),
    end: new FormControl<Date | null>(null),
  });
  /** The applied filter in words, printed beside the count so the fields and the table cannot disagree unseen. */
  readonly logSummary = computed(() => {
    const { q, from, to } = this.logQuery();
    const day = (key: string) => DAY.format(new Date(`${key}T12:00:00Z`));
    const dates = from && to ? (from === to ? `on ${day(from)}` : `${day(from)} to ${day(to)}`) : from ? `from ${day(from)}` : to ? `up to ${day(to)}` : '';
    return [q ? `“${q}”` : '', dates].filter(Boolean).join(', ');
  });
  /** A phone gets the calendar as a centred sheet, not a popup under the field. */
  readonly phone = signal(typeof matchMedia === 'function' && matchMedia('(max-width: 719.98px)').matches);

  /**
   * The log after the keyword and the dates, in the chosen order. The keyword
   * is a case-insensitive "contains" over the event, its reason and who did
   * it; the dates are whole days in the zone the stamps are printed in.
   */
  readonly matchedLog = computed(() => {
    const { q, from, to } = this.logQuery();
    const needle = q.toLowerCase();
    const rows = this.store
      .log()
      .filter((event) => {
        if (needle && ![event.what, event.reason ?? '', event.who].some((text) => text.toLowerCase().includes(needle))) {
          return false;
        }
        if (!from && !to) return true;
        const day = LOG_DAY.format(new Date(event.at));
        return (!from || day >= from) && (!to || day <= to);
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return this.logOrder() === 'desc' ? rows : rows.reverse();
  });
  readonly shownLog = computed(() => this.matchedLog().slice(0, this.store.logShown()));
  readonly logLeft = computed(() => Math.max(0, this.matchedLog().length - this.store.logShown()));

  searchLog(event: Event, q: string): void {
    event.preventDefault();
    // Unreadable dates are said, not searched around.
    this.logRange.markAllAsTouched();
    if (this.logRange.invalid) return;
    const { start, end } = this.logRange.value;
    this.logQuery.set({ q: q.trim(), from: dayKey(start), to: dayKey(end) });
    this.store.logShown.set(AmlDashboardStore.PAGE);
  }

  clearLog(keyword: HTMLInputElement): void {
    keyword.value = '';
    this.logDraft.set('');
    this.logRange.reset();
    this.logQuery.set({ q: '', from: '', to: '' });
    this.store.logShown.set(AmlDashboardStore.PAGE);
  }

  flipLogOrder(): void {
    this.logOrder.update((order) => (order === 'desc' ? 'asc' : 'desc'));
    this.store.logShown.set(AmlDashboardStore.PAGE);
  }

  readonly scaleLabel = computed(
    () =>
      `${this.store.total().toLocaleString('en-GB')} points, ${this.store.band().label}. ` +
      this.store.bands.map((band) => `${band.label}: ${this.range(band, ' to ')}`).join('. ') +
      '.',
  );

  /**
   * A row that has just been changed is washed once, the same wash a jump
   * from the summary gives it: after a revoke the row has LOST something, and
   * an absence is the one change the eye does not find on its own.
   */
  private readonly onChange = effect(() => {
    const notice = this.store.notice();
    if (!notice) return;
    // After the row has been re-rendered with its new contents.
    setTimeout(() => this.wash(document.getElementById('score-' + notice.parameterId)));
  });

  /**
   * The first event, or the first closed case, lands in the row the empty
   * message was holding, and is washed once so the hand-over is seen. Only
   * on the change from none to some: a table that opens with rows is not
   * news.
   */
  private had = { log: -1, archive: -1 };
  private readonly onFirst = effect(() => {
    const now = { log: this.store.log().length, archive: this.store.archive().length };
    const first = (['log', 'archive'] as const).filter((key) => this.had[key] === 0 && now[key] > 0);
    this.had = now;
    for (const key of first) {
      const table = key === 'log' ? '.tbl--audit' : '.tbl--archive';
      setTimeout(() => this.wash(document.querySelector<HTMLElement>(`aml-dashboard ${table} tbody tr`)));
    }
  });

  private wash(row: HTMLElement | null): void {
    row?.animate(
      [{ backgroundColor: 'var(--color-background-info-subdued)' }, { backgroundColor: 'transparent' }],
      { duration: 800, easing: 'ease-out' },
    );
  }

  /**
   * From the popover: the menu hands focus back to its button as it closes,
   * so the jump waits a tick or its own focus would be taken straight back.
   */
  /**
   * The panel holds links, not menu items, so Material puts focus nowhere
   * useful when it opens. The first field takes it.
   */
  focusSection(): void {
    setTimeout(() =>
      document.querySelector<HTMLElement>('.pop--drivers .drivers--all .text-btn')?.focus({ preventScroll: true }),
    );
  }

  jumpSoon(row: ScoreRow): void {
    setTimeout(() => this.jump(row));
  }

  /**
   * Takes the agent from a line in the summary to that field's row in the
   * score-card: scrolled to the middle, washed once so the eye lands on it,
   * and focus left on its Override button - the likeliest next press.
   */
  jump(row: ScoreRow): void {
    // The score-card is on Overview. From either other tab the row is not in
    // the page at all, so the link used to do nothing: go there first, then
    // make the jump once the tab's content has been put back.
    if (this.store.tab() !== 'overview') {
      this.store.tab.set('overview');
      setTimeout(() => this.jump(row), 50);
      return;
    }
    const target = document.getElementById('score-' + row.parameter.id);
    if (!target) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    this.wash(target);
    target.querySelector<HTMLElement>('.src .icon-btn')?.focus({ preventScroll: true });
  }

  /** "just now", "5 minutes ago", "4 days ago" - the largest whole unit. */
  since(iso: string): string {
    const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (seconds < 60) return 'just now';
    const steps: [limit: number, size: number, unit: Intl.RelativeTimeFormatUnit][] = [
      [3600, 60, 'minute'],
      [86400, 3600, 'hour'],
      [86400 * 30, 86400, 'day'],
      [86400 * 365, 86400 * 30, 'month'],
      [Infinity, 86400 * 365, 'year'],
    ];
    const [, size, unit] = steps.find(([limit]) => seconds < limit)!;
    return RELATIVE.format(-Math.floor(seconds / size), unit);
  }

  tone(band: RiskBand): PillTone {
    return BAND_TONE[band.id];
  }

  range(band: RiskBand, join = '–'): string {
    return band.end === null ? `${band.start}+` : `${band.start}${join}${band.end}`;
  }

  day(date: Date): string {
    return DAY.format(date);
  }

  /** "until revoked", or "until 20 Dec 2026". */
  overrideSpan(row: ScoreRow): string {
    return row.overrideEnds ? `until ${DAY.format(row.overrideEnds)}` : 'until revoked';
  }
}
