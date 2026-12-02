// Голосование за новые функции (тариф «Умница») — порт app/lib/screens/plans/poll.dart.
// Голосование создаёт и открывает админка (раздел «Голосования»). При входе — попап с Оси и вариантами;
// «Скрыть» — голосование ждёт в настройках (первая вкладка), пока человек не проголосует.
// Сервер: poll_current / poll_vote / poll_hide (миграция 0022_polls.sql в репозитории приложения).
import { useEffect, useState, useSyncExternalStore } from "react";
import { L, tr } from "@/i18n";
import { Appear, Button, Card, Check, Icon, Osi, type OsiMood, openSheet, toast } from "@/ui";
import { sb } from "../../sb";
import { Plans } from "./plans";
import "./poll.css";

type Tx = Partial<Record<"ru" | "pl" | "en", string>>;
export interface Poll { id: number; mood: OsiMood; title: Tx; intro: Tx; allow_custom: boolean; hidden: boolean; options: { id: number; text: Tx }[] }

/** Текст на языке интерфейса; если его нет — на любом из написанных. */
export const pick = (t: Tx | undefined, fallback = ""): string => {
  for (const l of [L.lang, "en", "ru", "pl"] as const) { const v = t?.[l]?.trim(); if (v) return v; }
  return fallback;
};
const titleOf = (p: Poll) => pick(p.title, tr("Что добавить в OSIRIS дальше?"));
const introOf = (p: Poll) => pick(p.intro, tr("Ты на «Умнице» — поэтому именно ты решаешь, что появится в OSIRIS дальше. Выбери, что тебе нужнее всего."));

let current: Poll | null = null;
let showing = false;
const subs = new Set<() => void>();
const set = (p: Poll | null) => { current = p; subs.forEach((f) => f()); };

export const Polls = {
  get current() { return current; },
  subscribe(f: () => void) { subs.add(f); return () => void subs.delete(f); },

  /** Открытое голосование, в котором я ещё не голосовал (только у «Умницы»). */
  async refresh(): Promise<Poll | null> {
    if (Plans.current !== "smart") { set(null); return null; }
    const { data, error } = await sb.rpc("poll_current");
    if (!error) set(data && typeof data === "object" ? (data as Poll) : null);
    return current;
  },

  /** При входе: попап, если голосование открыто и человек его ещё не скрывал. true — показали. */
  async maybeShow(): Promise<boolean> {
    if (showing) return false;
    const p = await Polls.refresh().catch(() => null);
    if (!p || p.hidden) return false;
    showing = true;
    try { await openSheet((close) => <PollSheet poll={p} close={() => close()} />, { dismissable: false }); } finally { showing = false; }
    return true;
  },

  /** Голос: вариант или свой текст. Возвращает код ошибки или null. */
  async vote(p: Poll, option: number | null, custom: string | null): Promise<string | null> {
    try {
      const { data, error } = await sb.rpc("poll_vote", { p_poll: p.id, p_option: option, p_custom: custom, p_lang: L.lang, p_platform: "web" });
      if (error) return "network";
      const err = (data as { error?: string } | null)?.error ?? null;
      if (!err || err === "already") set(null);
      return err === "already" ? null : err;
    } catch { return "network"; }
  },

  async hide(p: Poll) {
    set({ ...p, hidden: true });
    await sb.rpc("poll_hide", { p_poll: p.id, p_platform: "web" }).then(() => {}, () => {}); // не дошло — попап просто покажется ещё раз
  },
};

export const usePoll = () => useSyncExternalStore(Polls.subscribe, () => current);

function PollSheet({ poll, close }: { poll: Poll; close: () => void }) {
  const [stage, setStage] = useState<"choose" | "thanks" | "hidden">("choose");
  useEffect(() => {
    if (stage === "choose") return;
    const t = setTimeout(close, stage === "thanks" ? 2400 : 4200);
    return () => clearTimeout(t);
  }, [stage, close]);
  return (
    <div className="poll-sheet">
      {stage === "thanks" ? <Thanks /> : stage === "hidden" ? <WaitsInSettings ok={close} /> : (
        <PollBody poll={poll} onVoted={() => setStage("thanks")} onHide={() => { void Polls.hide(poll); setStage("hidden"); }} />
      )}
    </div>
  );
}

/** Сам выбор — общий для попапа и вкладки в настройках. Без onHide — кнопки «Скрыть» нет. */
export function PollBody({ poll, onVoted, onHide }: { poll: Poll; onVoted: () => void; onHide?: () => void }) {
  const [option, setOption] = useState<number | null>(null); // -1 — свой вариант
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = option != null && (option !== -1 || custom.trim().length > 0);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const err = await Polls.vote(poll, option === -1 ? null : option, option === -1 ? custom.trim() : null);
    setBusy(false);
    if (!err) return onVoted();
    const closed = err === "closed" || err === "plan";
    toast(closed ? tr("Голосование уже закрыто") : tr("Не получилось отправить голос. Проверь интернет."), "error");
    if (closed) void Polls.refresh();
  };
  const Choice = ({ id, text, i, icon }: { id: number; text: string; i: number; icon?: string }) => (
    <Appear i={i}>
      <Card className={`poll-choice${option === id ? " on" : ""}`} color={option === id ? "butter" : null} seed={i + 3} lift={option === id ? 4 : 2} padding="12px 14px"
        onClick={() => setOption(id)} role="radio" aria-checked={option === id} tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOption(id); } }}>
        <span className="poll-check" aria-hidden><Check value={option === id} size={22} /></span>
        <b>{text}</b>
        {icon && <Icon name={icon} size={17} />}
      </Card>
    </Appear>
  );
  return (
    <div className="poll">
      <Osi size={104} mood={poll.mood} />
      <h2>{titleOf(poll)}</h2>
      <p>{introOf(poll)}</p>
      <div className="poll-list" role="radiogroup" aria-label={titleOf(poll)}>
        {poll.options.map((o, i) => <Choice key={o.id} id={o.id} text={pick(o.text)} i={i} />)}
        {poll.allow_custom && <Choice id={-1} text={tr("Свой вариант")} i={poll.options.length} icon="pencil" />}
        {option === -1 && (
          <textarea className="poll-custom" autoFocus maxLength={500} rows={3} value={custom} placeholder={tr("Напиши, что тебе нужно")} onChange={(e) => setCustom(e.target.value)} />
        )}
      </div>
      <div className="poll-btns">
        <Button expand color="orange" busy={busy} disabled={!ready} onClick={send}>{tr("Подтверждаю")}</Button>
        {onHide && <Button expand ghost disabled={busy} onClick={onHide}>{tr("Скрыть")}</Button>}
      </div>
    </div>
  );
}

function Thanks() {
  return (
    <div className="poll poll-done">
      <Osi size={120} mood="excited" />
      <h2>{tr("Спасибо! Голос учтён")}</h2>
      <p>{tr("Мы посмотрим на все голоса и возьмёмся за самое нужное.")}</p>
    </div>
  );
}

/** После «Скрыть»: Оси машет, а путь «Настройки → Голосование» складывается из бумажных ярлыков. */
function WaitsInSettings({ ok }: { ok: () => void }) {
  return (
    <div className="poll poll-done">
      <Osi size={112} mood="happy" wave />
      <h2>{tr("Выбор ждёт тебя в настройках")}</h2>
      <div className="poll-path" aria-hidden>
        <Card seed={7} padding="9px 14px" className="poll-step s0"><Icon name="settings" size={17} /><b>{tr("Настройки")}</b></Card>
        <span className="poll-step s1"><Icon name="right" size={18} /></span>
        <Card seed={9} color="orange" padding="9px 14px" className="poll-step s2"><Icon name="hand" size={17} /><b>{tr("Голосование")}</b></Card>
      </div>
      <p className="small">{tr("Проголосовать можно в любой момент: Настройки → Голосование.")}</p>
      <Button expand ghost onClick={ok}>{tr("Понятно")}</Button>
    </div>
  );
}

/** Вкладка «Голосование» в настройках. */
export function PollTab({ poll }: { poll: Poll | null }) {
  const [done, setDone] = useState(false);
  if (done) return <Thanks />;
  if (!poll) return <div className="poll poll-done"><Osi size={96} mood="calm" /><h2>{tr("Голосований сейчас нет")}</h2></div>;
  return <PollBody key={poll.id} poll={poll} onVoted={() => setDone(true)} />;
}
