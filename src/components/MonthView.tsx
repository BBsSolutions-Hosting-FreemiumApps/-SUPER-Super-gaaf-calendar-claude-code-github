/**
 * MonthView — het maandraster van de evenementenkalender.
 *
 * Structuur: een koprij met de weekdagafkortingen (maandag eerst) en daaronder
 * zes weekrijen van zeven dagen, voorafgegaan door een smalle kolom met het
 * ISO-weeknummer.
 *
 * Toegankelijkheid:
 * - De tabel volgt het ARIA-grid-patroon: `role="grid"` met `role="row"`,
 *   `role="columnheader"`, `role="rowheader"` en `role="gridcell"`.
 * - Roving tabindex: precies één dagcel heeft `tabIndex=0` — de geselecteerde
 *   dag, anders vandaag zolang die in het raster staat, anders de eerste van de
 *   maand. Pijltjestoetsen verplaatsen de selectie (`onSelectDate`) én de
 *   focus; die focus wordt programmatisch gezet via een ref-map van
 *   `LocalDate` naar dagcel.
 * - Elke dagcel heeft een volledige naam ("zondag 20 september 2026,
 *   3 evenementen"), zodat ook de samengeknepen weergave op een smal scherm —
 *   waar alleen gekleurde punten overblijven — volledig voorleesbaar is.
 * - Vandaag wordt gemarkeerd met een gevulde cirkel in `--today` én met
 *   `aria-current="date"`; kleur is dus nooit de enige drager.
 *
 * Het component is volledig gestuurd door zijn props: de geselecteerde dag en
 * het anker komen van buiten, er is geen interne dag-staat.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import type { Category, CategoryId, LocalDate, Occurrence } from '../types'
import {
  MONTH_LABELS,
  WEEKDAY_LABELS_LONG,
  WEEKDAY_LABELS_SHORT,
  addDays,
  addMonths,
  formatDayLong,
  isSameMonth,
  isToday,
  isWeekend,
  isoWeekNumber,
  monthGridDays,
  parseLocal,
  startOfMonth,
  startOfWeek,
  toLocalDate,
} from '../lib/date'
import { groupByDate } from '../lib/occurrences'
import { EventChip } from './EventChip'
import './MonthView.css'

export interface MonthViewProps {
  anchor: Date
  occurrences: Occurrence[]
  categories: Category[]
  selectedDate: Date
  onSelectDate(date: Date): void
  onOpenOccurrence(occurrence: Occurrence): void
  onCreateAt(date: Date): void
}

/** Dagen per weekrij. */
const DAYS_PER_WEEK = 7

/** Hoeveel chips er maximaal in één dagcel passen; de rest gaat in "+N meer". */
const MAX_CHIPS_PER_DAY = 3

/* ------------------------------------------------------------------ *
 * Labels
 * ------------------------------------------------------------------ */

/** `'geen evenementen'` | `'1 evenement'` | `'3 evenementen'`. */
function eventCountLabel(count: number): string {
  if (count <= 0) return 'geen evenementen'
  if (count === 1) return '1 evenement'
  return `${count} evenementen`
}

/** `'20 september'` — zonder jaar, voor de "+N meer"-knop. */
function formatDayAndMonth(date: Date): string {
  return `${date.getDate()} ${MONTH_LABELS[date.getMonth()] ?? ''}`.trim()
}

/** `'Nog 2 evenementen op 20 september tonen'`. */
function moreButtonLabel(count: number, date: Date): string {
  const noun = count === 1 ? 'evenement' : 'evenementen'
  return `Nog ${count} ${noun} op ${formatDayAndMonth(date)} tonen`
}

/** Toegankelijke naam van een dagcel. */
function dayCellLabel(date: Date, count: number): string {
  return `${formatDayLong(date)}, ${eventCountLabel(count)}`
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

export function MonthView({
  anchor,
  occurrences,
  categories,
  selectedDate,
  onSelectDate,
  onOpenOccurrence,
  onCreateAt,
}: MonthViewProps): JSX.Element {
  // Een nieuw `Date`-object met dezelfde tijd mag de memo's niet ongeldig
  // maken; daarom wordt er op de tijdwaarde gememoïseerd.
  const anchorTime = anchor.getTime()

  const days = useMemo(() => monthGridDays(new Date(anchorTime)), [anchorTime])

  const weeks = useMemo(() => {
    const rows: Date[][] = []
    for (let index = 0; index < days.length; index += DAYS_PER_WEEK) {
      rows.push(days.slice(index, index + DAYS_PER_WEEK))
    }
    return rows
  }, [days])

  const grouped = useMemo(() => groupByDate(occurrences), [occurrences])

  const categoryById = useMemo(() => {
    const map = new Map<CategoryId, Category>()
    for (const category of categories) map.set(category.id, category)
    return map
  }, [categories])

  const selectedIso = toLocalDate(selectedDate)

  /** De enige dagcel met `tabIndex=0`. */
  const rovingIso = useMemo((): LocalDate => {
    if (days.some((day) => toLocalDate(day) === selectedIso)) return selectedIso
    const todayInGrid = days.find((day) => isToday(day))
    if (todayInGrid !== undefined) return toLocalDate(todayInGrid)
    return toLocalDate(startOfMonth(new Date(anchorTime)))
  }, [days, selectedIso, anchorTime])

  /* ------------------------------------------------------- focusbeheer -- */

  /** `LocalDate` → dagcel, voor programmatische focus na toetsnavigatie. */
  const cellRefs = useRef(new Map<LocalDate, HTMLDivElement>())

  /** Dag die na de eerstvolgende render focus moet krijgen. */
  const pendingFocus = useRef<LocalDate | null>(null)

  const registerCell = useCallback((node: HTMLDivElement | null): void => {
    if (node === null) return
    const iso = node.dataset['date']
    if (iso !== undefined) cellRefs.current.set(iso, node)
  }, [])

  // Cellen van een vorige maand opruimen: React meldt het losmaken met `null`
  // en verraadt daarbij niet om welke dag het ging.
  useEffect(() => {
    const valid = new Set(days.map((day) => toLocalDate(day)))
    for (const iso of [...cellRefs.current.keys()]) {
      if (!valid.has(iso)) cellRefs.current.delete(iso)
    }
  }, [days])

  // Staat de dag nog niet in het raster (bv. na PageUp), dan is de kans groot
  // dat de app het anker verschuift; de focus volgt dan na de volgende render.
  useEffect(() => {
    const iso = pendingFocus.current
    if (iso === null) return
    pendingFocus.current = null
    cellRefs.current.get(iso)?.focus()
  })

  /** Focus de cel van `date`, nu of zodra die er staat. */
  const focusDate = useCallback((date: Date): void => {
    const iso = toLocalDate(date)
    const cell = cellRefs.current.get(iso)
    if (cell === undefined) {
      pendingFocus.current = iso
      return
    }
    pendingFocus.current = null
    cell.focus()
  }, [])

  /* ----------------------------------------------------------- toetsen -- */

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      const target = event.target
      // Alleen een dagcel navigeert; toetsen binnen een chip of de
      // "+N meer"-knop laten we met rust.
      if (!(target instanceof HTMLElement)) return
      if (target.getAttribute('role') !== 'gridcell') return
      if (event.altKey || event.ctrlKey || event.metaKey) return

      const iso = target.dataset['date']
      if (iso === undefined) return
      const current = parseLocal(iso)
      if (Number.isNaN(current.getTime())) return

      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault()
        onCreateAt(current)
        return
      }

      let next: Date
      switch (event.key) {
        case 'ArrowLeft':
          next = addDays(current, -1)
          break
        case 'ArrowRight':
          next = addDays(current, 1)
          break
        case 'ArrowUp':
          next = addDays(current, -DAYS_PER_WEEK)
          break
        case 'ArrowDown':
          next = addDays(current, DAYS_PER_WEEK)
          break
        case 'Home':
          next = startOfWeek(current)
          break
        case 'End':
          next = addDays(startOfWeek(current), DAYS_PER_WEEK - 1)
          break
        case 'PageUp':
          next = addMonths(current, -1)
          break
        case 'PageDown':
          next = addMonths(current, 1)
          break
        default:
          return
      }

      // Voorkomt dat de pagina meescrollt bij pijltjes, Home/End en PageUp/Down.
      event.preventDefault()
      onSelectDate(next)
      focusDate(next)
    },
    [focusDate, onCreateAt, onSelectDate],
  )

  /* -------------------------------------------------------------- muis -- */

  const handleCellClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      const iso = event.currentTarget.dataset['date']
      if (iso === undefined) return
      const date = parseLocal(iso)
      if (Number.isNaN(date.getTime())) return
      onSelectDate(date)
      // Safari geeft een div met tabindex geen focus bij een klik; expliciet
      // focussen houdt de roving tabindex gelijk aan wat je ziet.
      focusDate(date)
    },
    [focusDate, onSelectDate],
  )

  const handleCellDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      // Alleen de lege ruimte opent het formulier: een dubbelklik op een chip
      // of op "+N meer" bubbelt hier ook naartoe.
      const target = event.target
      if (target instanceof HTMLElement && target.closest('button') !== null) return

      const iso = event.currentTarget.dataset['date']
      if (iso === undefined) return
      const date = parseLocal(iso)
      if (Number.isNaN(date.getTime())) return
      onCreateAt(date)
    },
    [onCreateAt],
  )

  const handleMoreClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>): void => {
      // Niet doorborrelen naar de dagcel: die zou de dag nogmaals selecteren.
      event.stopPropagation()
      const iso = event.currentTarget.dataset['date']
      if (iso === undefined) return
      const date = parseLocal(iso)
      if (Number.isNaN(date.getTime())) return
      onSelectDate(date)
    },
    [onSelectDate],
  )

  /* ------------------------------------------------------------ render -- */

  const headerDays = weeks[0] ?? []

  return (
    <div className="month-view">
      <div className="month-view__grid" role="grid" aria-label="Maandkalender" onKeyDown={handleKeyDown}>
        <div className="month-view__head" role="rowgroup">
          <div className="month-view__weekdays" role="row">
            <div className="month-view__weeknumber month-view__weeknumber--head" role="columnheader">
              <span aria-hidden="true">wk</span>
              <span className="sr-only">Weeknummer</span>
            </div>
            {WEEKDAY_LABELS_SHORT.map((short, index) => {
              const headerDay = headerDays[index]
              const weekend = headerDay !== undefined && isWeekend(headerDay)
              return (
                <div
                  key={short}
                  role="columnheader"
                  className={`month-view__weekday${weekend ? ' month-view__weekday--weekend' : ''}`}
                >
                  <span aria-hidden="true">{short}</span>
                  <span className="sr-only">{WEEKDAY_LABELS_LONG[index] ?? short}</span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="month-view__body" role="rowgroup">
          {weeks.map((week) => {
            const firstDay = week[0]
            if (firstDay === undefined) return null
            const weekIso = toLocalDate(firstDay)
            const weekNumber = isoWeekNumber(firstDay)

            return (
              <div className="month-view__week" role="row" key={weekIso}>
                <div className="month-view__weeknumber" role="rowheader">
                  <span aria-hidden="true">{weekNumber}</span>
                  <span className="sr-only">{`Week ${weekNumber}`}</span>
                </div>

                {week.map((day) => {
                  const iso = toLocalDate(day)
                  const dayOccurrences = grouped.get(iso) ?? []
                  const visible = dayOccurrences.slice(0, MAX_CHIPS_PER_DAY)
                  const hidden = dayOccurrences.length - visible.length
                  const today = isToday(day)
                  const selected = iso === selectedIso

                  const className = [
                    'month-view__day',
                    isSameMonth(day, anchor) ? '' : 'month-view__day--outside',
                    isWeekend(day) ? 'month-view__day--weekend' : '',
                    today ? 'month-view__day--today' : '',
                    selected ? 'month-view__day--selected' : '',
                    dayOccurrences.length === 0 ? '' : 'month-view__day--has-events',
                  ]
                    .filter((part) => part !== '')
                    .join(' ')

                  return (
                    <div
                      key={iso}
                      ref={registerCell}
                      data-date={iso}
                      role="gridcell"
                      className={className}
                      tabIndex={iso === rovingIso ? 0 : -1}
                      aria-selected={selected}
                      aria-current={today ? 'date' : undefined}
                      aria-label={dayCellLabel(day, dayOccurrences.length)}
                      onClick={handleCellClick}
                      onDoubleClick={handleCellDoubleClick}
                    >
                      <div className="month-view__daytop">
                        <span className="month-view__daynumber" aria-hidden="true">
                          {day.getDate()}
                        </span>
                      </div>

                      <div className="month-view__events">
                        {visible.map((occurrence) => (
                          <EventChip
                            key={occurrence.key}
                            occurrence={occurrence}
                            category={categoryById.get(occurrence.event.categoryId)}
                            variant="compact"
                            onSelect={onOpenOccurrence}
                          />
                        ))}

                        {hidden > 0 ? (
                          <button
                            type="button"
                            className="month-view__more"
                            data-date={iso}
                            onClick={handleMoreClick}
                            aria-label={moreButtonLabel(hidden, day)}
                          >
                            <span aria-hidden="true">{`+${hidden} meer`}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
