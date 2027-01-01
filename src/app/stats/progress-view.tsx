import { useEffect, useRef, useState, type ReactNode } from "react";
import { LearningRate } from "@/components/stats/learning-rate";
import {
  lengthInDays,
  move,
  period,
  start,
  totals,
  weekday,
  type Counts,
  type Progress,
  type Mode,
} from "@/lib/study-progress";
import { shiftDateKey as add } from "@/lib/timezone";
import "./progress.css";

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const fullMonth = format({ month: "long", year: "numeric" }),
  shortMonth = format({ month: "short" }),
  brief = format({ month: "short", day: "numeric" }),
  longDay = format({
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const count = new Intl.NumberFormat("en-GB");
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const num = (key: string) => Number(key.slice(-2));
function range(a: string, b: string) {
  const year = a.slice(0, 4) !== b.slice(0, 4);
  if (year)
    return (
      brief.format(new Date(a)) +
      " " +
      a.slice(0, 4) +
      " – " +
      brief.format(new Date(b)) +
      " " +
      b.slice(0, 4)
    );
  if (a === b) return brief.format(new Date(a));
  return (
    (a.slice(0, 7) === b.slice(0, 7) ? num(a) : brief.format(new Date(a))) +
    "–" +
    brief.format(new Date(b))
  );
}
const rate = (v: Counts) =>
  v.tests ? Math.round((v.hits * 100) / v.tests) + "%" : "—";
const fraction = (v: Counts) =>
  v.tests
    ? count.format(v.hits) + " / " + count.format(v.tests) + " · " + rate(v)
    : "—";

const paths = {
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  up: "M5 19 19 5M6 5h13v13",
  down: "M5 9l7 7 7-7",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 11v5m0-9v.3",
  close: "M5 5l14 14M5 19 19 5",
};
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={paths[name]} />
    </svg>
  );
}

function Detail({
  title,
  children,
  dismiss,
}: {
  title: string;
  children: ReactNode;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const last = document.activeElement;
    if (el.showModal) el.showModal(); else el.setAttribute("open", "");
    return () => {
      el.close?.();
      if (last instanceof HTMLElement) last.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      aria-labelledby="detail-title"
      ref={ref}
      onCancel={dismiss}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss();
        }
      }}
    >
      <div className="head">
        <h2 id="detail-title">{title}</h2>
        <button className="icon" aria-label="Close" onClick={dismiss}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
const explanation = (
  <p>
    Your share of Secure ratings after at least seven full days since the card’s
    last rating. Older Good and Easy ratings count too. A dash means there were
    no qualifying ratings.
  </p>
);
function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="line">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

type Props = {
  days: Progress;
  today: string;
  goal: number;
  zone: string;
  legacy?: boolean;
};
type Selection = { mode: Mode; date?: string };
type Span = ReturnType<typeof period>;

function Calendar({
  days,
  today,
  goal,
  first,
  span,
  week,
  select,
}: Props & {
  span: Span;
  first: string;
  week: boolean;
  select: (key: string) => void;
}) {
  const dates = Array.from({ length: lengthInDays(span.a, span.end) }, (_, i) =>
    add(span.a, i),
  );
  const max = Math.max(goal, ...dates.map((k) => days[k]?.reviews ?? 0));
  return (
    <>
      <div className={week ? "dates plot" : "dates"}>
        {week ? (
          <div className="target" style={{ bottom: 54 + (goal / max) * 125 }} />
        ) : (
          <>
            {weekdays.map((day) => (
              <div key={day} className="dow">
                {day}
              </div>
            ))}
            {Array.from({ length: weekday(span.a) }, (_, i) => (
              <i key={i} />
            ))}
          </>
        )}
        {dates.map((k) => {
          const c = days[k]?.reviews ?? 0,
            disabled = k > today || k < first;
          const label =
            k > today
              ? "upcoming"
              : k < first
                ? "no history"
                : c + (c === 1 ? " rated review" : " rated reviews");
          return (
            <button
              key={k}
              data-day={k}
              disabled={disabled}
              onClick={() => select(k)}
              aria-label={longDay.format(new Date(k)) + ", " + label}
              aria-current={k === today ? "date" : undefined}
              className={
                (week
                  ? "col"
                  : "cell " +
                    (disabled
                      ? "future"
                      : c >= goal
                        ? "on"
                        : c
                          ? "partial"
                          : "off")) + (k === today ? " now" : "")
              }
            >
              {week ? (
                <>
                  <span className="track">
                    <i
                      className={
                        "bar " + (!c ? "empty" : c < goal ? "short" : "")
                      }
                      style={{ height: Math.max(c ? 5 : 2, (c / max) * 125) }}
                    >
                      <b>{disabled ? "" : c}</b>
                    </i>
                  </span>
                  <small>{weekdays[weekday(k)]}</small>
                  <span className="dayno">{num(k)}</span>
                </>
              ) : (
                <>
                  <small>{num(k)}</small>
                  {c > 0 && <strong>{c}</strong>}
                </>
              )}
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span>
          <i className="dot" />
          {goal}+ reviews
        </span>
        {goal > 1 && (
          <span>
            <i className="dot partial" />
            1–{goal - 1}
          </span>
        )}
        <span>
          <i className="dot off" />
          No reviews
        </span>
      </div>
    </>
  );
}

function Months({
  days,
  today,
  legacy,
  first,
  span,
  select,
}: Props & { span: Span; first: string; select: (key: string) => void }) {
  return (
    <>
      <div className="yearrow hdr">
        <span>Month</span>
        <span>Days studied</span>
        <span>New</span>
        <span>Recall</span>
      </div>
      {Array.from({ length: 12 }, (_, i) => {
        const key = move(span.a, "month", 11 - i),
          end = add(move(key, "month", 1), -1);
        if (key > today || end < first) return null;
        const m = totals(
          days,
          key < first ? first : key,
          end > today ? today : end,
        );
        const title = fullMonth.format(new Date(key));
        return (
          <button
            className={
              "yearrow " + (key === start(today, "month") ? "current" : "")
            }
            key={key}
            data-month={key}
            onClick={() => select(key)}
            aria-label={
              title +
              ", " +
              m.days +
              " of " +
              m.span +
              " days studied" +
              (legacy ? "" : ", " + m.new + " new cards, recall " + rate(m))
            }
          >
            <span>{shortMonth.format(new Date(key))}</span>
            <span className="trail">
              <i>
                <u style={{ width: (m.days / m.span) * 100 + "%" }} />
              </i>
              <em>
                {m.days}/{m.span}
              </em>
            </span>
            <span>{legacy ? "—" : m.new}</span>
            <span>{rate(m)}</span>
            <Icon name="right" />
          </button>
        );
      })}
      <p className="note">
        Tap a month to see its reviews. Recall uses gaps of 7+ days.
      </p>
    </>
  );
}

function Compare({
  span: s,
  legacy,
  onRecall,
}: {
  span: Span;
  legacy?: boolean;
  onRecall: () => void;
}) {
  const old = s.previous,
    v = s.current;
  return (
    <section className="compare">
      <div className="subhead">
        <h3>Comparison</h3>
        <span>{old ? range(s.prev, s.until) : "—"}</span>
        <span>{range(s.from, s.to)}</span>
      </div>
      <div className="row">
        <span>Reviews</span>
        <span>{old ? count.format(old.reviews) : "—"}</span>
        <b>{count.format(v.reviews)}</b>
      </div>
      {!legacy && (
        <>
          <div className="row">
            <span>New cards</span>
            <span>{old ? count.format(old.new) : "—"}</span>
            <b>{count.format(v.new)}</b>
          </div>
          <div className="row">
            <span>
              <button onClick={onRecall}>
                Recall after 7d+ <Icon name="info" />
              </button>
            </span>
            <span>{old ? rate(old) : "—"}</span>
            <b>{rate(v)}</b>
          </div>
        </>
      )}
    </section>
  );
}

function Pace({ today, days }: { today: string; days: Progress }) {
  const since = "2026-09-01";
  const avg = (key: string) =>
    totals(days, key, today).new / lengthInDays(key, today);
  return (
    <details className="pace">
      <summary>
        New cards per day <Icon name="down" />
      </summary>
      <LearningRate
        pace={{
          today: days[today]?.new ?? 0,
          weekAverage: avg(add(today, -6)),
          monthAverage: avg(add(today, -29)),
          sinceSeptemberAverage: today >= since ? avg(since) : undefined,
        }}
      />
    </details>
  );
}

export function ProgressView(props: Props) {
  const { days, today, legacy, zone } = props;
  const [{ mode, date }, setSelection] = useState<Selection>({ mode: "month" });
  const [detail, setDetail] = useState<string>();
  const monthTab = useRef<HTMLButtonElement>(null);
  const first = Object.keys(days).sort()[0] ?? today;
  const focus = !date || date >= today ? today : date < first ? first : date;
  const s = period(days, mode, focus, first, today);
  const { current, previous, delta } = s;
  const heading =
    mode === "year"
      ? s.a.slice(0, 4)
      : mode === "month"
        ? fullMonth.format(new Date(s.a))
        : range(s.a, s.end) +
          (s.a.slice(0, 4) === s.end.slice(0, 4) ? " " + s.a.slice(0, 4) : "");
  const select = (newMode: Mode, key: string) => {
    setSelection({
      mode: newMode,
      date: start(key, newMode) === start(today, newMode) ? undefined : key,
    });
  };
  const picked = detail ? days[detail] : undefined;
  const title =
    detail === "info"
      ? "How it works"
      : detail === "recall"
        ? "Recall after 7+ days"
        : detail
          ? longDay.format(new Date(detail))
          : "";
  return (
    <div className="study-progress">
      <header>
        <h1>Progress</h1>
        <div className="actions">
          {s.end < today && (
            <button className="home" onClick={() => select(mode, today)}>
              Today
            </button>
          )}
          <button
            className="icon"
            aria-label="How progress is counted"
            onClick={() => setDetail("info")}
          >
            <Icon name="info" />
          </button>
        </div>
      </header>
      <nav className="tabs" aria-label="Time period">
        {(["week", "month", "year"] as const).map((t) => (
          <button
            key={t}
            ref={t === "month" ? monthTab : undefined}
            aria-pressed={mode === t}
            onClick={() => select(t, focus)}
          >
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
      <div className="nav">
        <button
          className="icon"
          disabled={s.a <= first}
          aria-label={"Previous " + mode}
          onClick={() => select(mode, add(s.a, -1))}
        >
          <Icon name="left" />
        </button>
        <b aria-live="polite">{heading}</b>
        <button
          className="icon"
          disabled={s.end >= today}
          aria-label={"Next " + mode}
          onClick={() => select(mode, add(s.end, 1))}
        >
          <Icon name="right" />
        </button>
      </div>
      {Object.keys(days).length === 0 ? (
        <p className="chart">Your first rating will appear here.</p>
      ) : (
        <>
          <section className={"chart " + mode} aria-label={heading}>
            <div className="hero">
              <div>
                <div className="big">
                  {current.days} <span>/ {current.span}</span>
                </div>
                <div className="unit">
                  Days studied{s.to < s.end ? " so far" : ""}
                </div>
              </div>
              <div className="delta">
                {previous && delta !== null ? (
                  <>
                    <span className={"badge" + (delta > 0 ? "" : " neutral")}>
                      {delta > 0 && (
                        <>
                          <Icon name="up" />+
                        </>
                      )}
                      {delta === 0
                        ? "No change"
                        : delta +
                          (s.points
                            ? " pts"
                            : Math.abs(delta) === 1
                              ? " day"
                              : " days")}
                    </span>
                    <div>
                      {previous.days} {previous.days === 1 ? "day" : "days"} ·{" "}
                      {mode === "year" ? s.prev.slice(0, 4) + " · " : ""}
                      {range(s.prev, s.until)}
                    </div>
                  </>
                ) : s.a < first ? (
                  "Since " + brief.format(new Date(first))
                ) : (
                  "No earlier comparison"
                )}
              </div>
            </div>
            {mode === "year" ? (
              <Months
                {...props}
                first={first}
                span={s}
                select={(k) => {
                  select("month", k);
                  window.scrollTo(0, 0);
                  monthTab.current?.focus({ preventScroll: true });
                }}
              />
            ) : (
              <Calendar
                {...props}
                first={first}
                span={s}
                week={mode === "week"}
                select={setDetail}
              />
            )}
          </section>
          {mode !== "year" && (
            <Compare
              span={s}
              legacy={legacy}
              onRecall={() => setDetail("recall")}
            />
          )}
          {!legacy && <Pace today={today} days={days} />}
        </>
      )}
      {detail && (
        <Detail title={title} dismiss={() => setDetail(undefined)}>
          {detail === "info" ? (
            <>
              <h3>Days studied</h3>
              <p>
                One rating counts as a study day. The colours show review
                volume. Shorter completed sets still count.
              </p>
              <h3>New cards</h3>
              <p>
                Each card counts once, on its first rating from either side.
                Daily averages include days off and always end today. Since Sep
                starts on 1 September 2026.
              </p>
              <h3>Recall after 7+ days</h3>
              {explanation}
              <h3>Dates</h3>
              <p>
                Dates use {zone}. History starts at your first rating. We
                compare the same part of the previous period where possible.
                Different lengths use the change in percentage of days studied,
                in points.
              </p>
            </>
          ) : detail === "recall" ? (
            <>
              <Line label={range(s.from, s.to)} value={fraction(current)} />
              {previous && (
                <Line
                  label={range(s.prev, s.until)}
                  value={fraction(previous)}
                />
              )}
              {explanation}
            </>
          ) : picked ? (
            <>
              <Line
                label="Rated reviews"
                value={count.format(picked.reviews)}
              />
              {!legacy && (
                <>
                  <Line label="New cards" value={picked.new} />
                  <Line label="Recall after 7+ days" value={fraction(picked)} />
                  {!picked.tests && (
                    <p>No cards were rated after a seven-day gap.</p>
                  )}
                </>
              )}
            </>
          ) : (
            <p>No rated reviews recorded for this day.</p>
          )}
        </Detail>
      )}
    </div>
  );
}
