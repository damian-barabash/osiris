// Подписки OSIRIS — порт app/lib/screens/plans/plans.dart и plan_art.dart.
// Оплата на сайте — Stripe: Checkout (оплата), портал Stripe (смена тарифа, отмена, карта, счета).
// Тариф включает сервер (функция store, вебхук Stripe) — браузер только открывает ссылки Stripe.
// Подписка из App Store / Google Play управляется в магазине; на сайте вторую не продаём.
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { L, tr } from "@/i18n";
import { Button, Card, Collapse, Cutout, Icon, Osi, SheetHeader, confirm, openSheet, toast, trackerIcons, type OsiMood } from "@/ui";
import { cubicPts, ellipsePts, rrectPts, shade, wobble, type Pt } from "@/paper/wobble";
import { sb } from "../../sb";
import { store, useStore } from "../../data/store";
import { fmtDay } from "../../format";
import "./plans.css";

export type Plan = "free" | "joy" | "smart";
/** Что упёрлось в лимит бесплатного тарифа (имена таблиц — как в ошибке сервера plan_limit:<таблица>). */
export type Limit = "projects" | "jobs" | "notes" | "trackers";
/** Все поводы показать подписки: лимиты таблиц плюс закрытый значок и дневной лимит сообщений Оси. */
export type PlanReason = Limit | "icon" | "osi";

const PLANS: Plan[] = ["free", "joy", "smart"];
const FREE = { projects: 1, jobs: 1, notes: 3, trackers: 2 } as const;
const INK = "#1F1D1A", CREAM = "#F6F0E3", BUTTER = "#F1E5A0", ORANGE = "#E2582B";

/** В бесплатном тарифе — первые 33 значка + значки по умолчанию. Тот же список в базе: free_icon() в 0015_plan_limits.sql. */
const FREE_ICONS = new Set([...trackerIcons.slice(0, 33), "run", "spark", "sun"]);

const errText = (e: unknown) => String((e as { message?: string })?.message ?? e);

/** Подписка пользователя и лимиты бесплатного тарифа (free: 1 проект, 1 работа, 3 заметки, 2 цели, половина значков). */
export const Plans = {
  freeProjects: FREE.projects, freeJobs: FREE.jobs, freeNotes: FREE.notes, freeGoals: FREE.trackers,

  /** Сообщений Оси в день. */
  osiPerDay: (p: Plan): number => ({ free: 1, joy: 20, smart: 100 })[p],

  /** Действующий тариф: у платного с истёкшим сроком — бесплатный. */
  get current(): Plan {
    const p = store.profile;
    if (!p) return "free";
    const plan = PLANS.find((x) => x === p.plan) ?? "free";
    if (plan === "free" || p.planLifetime || p.planUntil == null || p.planUntil.getTime() > Date.now()) return plan;
    return "free";
  },
  get free(): boolean { return Plans.current === "free"; },

  /** Почему нельзя добавить ещё (null — можно). adding — сколько добавляем сразу. */
  reason(l: PlanReason, adding = 1): string | null {
    if (!Plans.free) return null;
    const s = store;
    switch (l) {
      case "projects": return s.projects.length + adding > FREE.projects ? tr("В бесплатном плане — один проект.") : null;
      case "jobs": return s.jobs.length + adding > FREE.jobs ? tr("В бесплатном плане — одна работа.") : null;
      case "notes": return s.notes.length + adding > FREE.notes ? tr("В бесплатном плане — до 3 заметок.") : null;
      case "trackers": return s.trackers.length + adding > FREE.trackers ? tr("В бесплатном плане — до 2 целей.") : null;
      case "icon": return tr("Этот значок — в подписке. В бесплатном плане доступна половина значков.");
      case "osi": return tr("В бесплатном плане Оси отвечает на одно сообщение в день.");
    }
  },

  /** Достигнут ли лимит бесплатного тарифа. */
  blocked: (l: PlanReason): boolean => Plans.reason(l) != null,

  /** Можно ли создать ещё; если нет — сам открывает окно подписок и возвращает false. */
  allow(l: PlanReason): boolean {
    const why = Plans.reason(l);
    if (why == null) return true;
    void showPlans(why);
    return false;
  },

  /** Значок закрыт бесплатным тарифом. */
  iconLocked: (name: string): boolean => Plans.free && !FREE_ICONS.has(name),

  /** Сервер отказал (plan_limit:<таблица> / plan_icon) → окно подписок. */
  onServerBlock(why: string): void {
    const table = /plan_limit:(\w+)/.exec(why)?.[1];
    const l: PlanReason = table === "projects" || table === "jobs" || table === "notes" || table === "trackers" ? table : "icon";
    void showPlans(Plans.reason(l) ?? tr("Это доступно в подписке."));
  },

  /** Перейти на бесплатный (платный тариф включает только оплата). */
  async choose(p: Plan): Promise<void> {
    const { error } = await sb.rpc("choose_plan", { p_plan: p });
    if (error) throw error;
    await store.reloadProfile();
  },

  /** Действующая подписка оформлена на сайте (Stripe). */
  get fromWeb(): boolean { return store.profile?.planSource === "web" && Plans.current !== "free"; },
  /** Действующая подписка из App Store / Google Play. */
  get fromStore(): boolean { return store.profile?.planSource === "store" && Plans.current !== "free"; },

  /** Ссылка Stripe: оплата тарифа или (если подписка на сайте уже есть) портал. Уводит со страницы. */
  async checkout(plan: Plan): Promise<void> {
    const { data, error } = await sb.functions.invoke("store", { body: { action: "stripe_checkout", plan, lang: L.code } });
    if (error || !data?.url) throw new Error(await stripeErr(error, data));
    window.location.assign(data.url);
  },

  /** Портал Stripe: сменить тариф, отменить, поменять карту, скачать счета. */
  async manage(): Promise<void> {
    const { data, error } = await sb.functions.invoke("store", { body: { action: "stripe_portal", lang: L.code } });
    if (error || !data?.url) throw new Error(await stripeErr(error, data));
    window.location.assign(data.url);
  },

  /** Вернулись с оплаты (?paid=cs_…): сразу записать подписку и сказать спасибо. */
  async afterCheckout(): Promise<void> {
    const sid = new URLSearchParams(window.location.search).get("paid");
    if (!sid) return;
    history.replaceState(null, "", window.location.pathname + window.location.hash);
    for (let i = 0; i < 6; i++) {
      const { data } = await sb.functions.invoke("store", { body: { action: "stripe_sync", session_id: sid } });
      if (data?.active && (data.plan === "joy" || data.plan === "smart")) {
        await store.reloadProfile();
        await showPlanThanks(data.plan);
        return;
      }
      if (!data?.pending) break;
      await new Promise((r) => setTimeout(r, 1500)); // оплата ещё подтверждается (3-D Secure, BLIK)
    }
    await store.reloadProfile();
    toast(tr("Оплата ещё подтверждается. Подписка включится сама, как только банк её подтвердит."));
  },

  name: (p: Plan): string => ({ free: tr("Бесплатно"), joy: tr("Маленькие радости"), smart: tr("Умница") })[p],
  price: (p: Plan): string => ({ free: tr("0 zł"), joy: tr("14,99 zł"), smart: tr("29,99 zł") })[p],
  /** Цвет листа тарифа (null — обычный лист карточки). */
  color: (p: Plan): string | null => ({ free: null, joy: "butter", smart: "orange" })[p],

  features: (p: Plan): string[] => ({
    free: [
      tr("1 сообщение Оси в день"),
      tr("1 проект и 1 работа"),
      tr("3 заметки и 2 цели"),
      tr("Половина значков"),
      tr("Календарь, задачи, настроение и напоминания — без ограничений"),
    ],
    joy: [
      tr("20 сообщений Оси в день"),
      tr("Проекты, работы, заметки и цели — сколько угодно"),
      tr("Все значки"),
    ],
    smart: [
      tr("100 сообщений Оси в день"),
      tr("Всё из «Маленьких радостей»"),
      tr("Голос за новые функции: голосования прямо в приложении"),
    ],
  })[p],
};

// ---------------------------------------------------------------- Оси для карточки тарифа

const quadPts = (a: Pt, c: Pt, b: Pt): Pt[] => Array.from({ length: 24 }, (_, i) => {
  const t = i / 24, u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]] as Pt;
});

// контуры в координатах Оси 200×200 — считаются один раз
const NIGHTCAP = wobble([...quadPts([58, 34], [92, -6], [168, -14]), ...quadPts([168, -14], [150, 12], [142, 34]), [142, 34]], { seed: 5, amp: 1.2, step: 6 });
const NIGHTCAP_CUFF = wobble(rrectPts(52, 26, 96, 18, 9), { seed: 6, amp: 1, step: 6 });
const POMPOM = wobble(ellipsePts(170, -14, 11, 11), { seed: 7, amp: 1.4, step: 4 });
const BOARD = wobble([[100, -8], [164, 12], [100, 32], [36, 12]], { seed: 8, amp: 1, step: 6 });
const BAND = wobble(rrectPts(66, 18, 68, 24, 6), { seed: 9, amp: 0.9, step: 6 });
const TASSEL = wobble(rrectPts(-6, 0, 12, 20, 4), { seed: 10, amp: 0.7, step: 4 });
const BALLOON = wobble(cubicPts([[[0, -30], [22, -30], [26, -2], [0, 22]], [[0, 22], [-26, -2], [-22, -30], [0, -30]]]), { seed: 11, amp: 1, step: 5 });

const ART_MOOD: Record<Plan, OsiMood> = { free: "sleepy", joy: "happy", smart: "excited" };
/** Подложка-лист контрастного цвета, чтобы оранжевый Оси читался на любой карточке. */
const ART_BACK: Record<Plan, string> = { free: "#C4D3F2", joy: CREAM, smart: BUTTER };

const PaperPath = ({ d, color, lift = 2 }: { d: string; color: string; lift?: number }) => (
  <>
    <path d={d} fill={shade(color, 0.18)} transform={`translate(0 ${lift})`} />
    <path d={d} fill={color} />
  </>
);

/**
 * Оси для карточки тарифа:
 * free — сонный, в ночном колпаке, «1» (экономит силы: одно сообщение в день);
 * joy — счастливый, с воздушным шариком и конфетти, «20»;
 * smart — восторженный, в академической шапочке с кисточкой, «100».
 */
export function PlanArt({ plan, size = 112 }: { plan: Plan; size?: number }) {
  const s = size, osi = s * 0.8, ox = s * 0.14, oy = s * 0.2, k = osi / 200;
  const idx = PLANS.indexOf(plan);
  const back = useMemo(() => wobble(ellipsePts(s * 0.55, s * 0.6, s * 0.38, s * 0.38), { seed: 20 + idx, amp: 2, step: 7, freq: 0.3 }), [s, idx]);
  const label = String(Plans.osiPerDay(plan));
  const bw = label.length * 9.4 + 18, bh = 26;
  const bubble = useMemo(() => `${wobble(rrectPts(0, 0, bw, bh, 13), { seed: 12, amp: 0.8, step: 6 })} M${bw * 0.62} ${bh - 2}L${bw * 0.86} ${bh + 9}L${bw * 0.86 - 2} ${bh - 4}Z`, [bw]);
  // шарик привязан к руке Оси
  const ax = ox + 176 * k, ay = oy + 112 * k, tx = s * 0.94, ty = s * 0.2;
  const confetti = plan === "joy" ? [ORANGE, "#2F8794", "#9C9FDD"] : plan === "smart" ? [CREAM, INK, CREAM] : [];
  const spots: Pt[] = [[s * 0.06, s * 0.62], [s * 0.2, s * 0.9], [s * 0.95, s * 0.74]];
  const r = s * 0.05;

  return (
    <div className="plan-art" style={{ width: s, height: s }} aria-hidden>
      <svg className="plan-art-layer" width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
        <PaperPath d={back} color={ART_BACK[plan]} />
        {plan === "joy" && (
          <>
            <path d={`M${ax} ${ay}Q${ax + 10} ${(ay + ty) / 2} ${tx} ${ty + 14}`} fill="none" stroke="rgba(31,29,26,0.6)" strokeWidth={1.2} />
            <g transform={`translate(${tx} ${ty})`}>
              <g className="plan-sway">
                <g transform={`scale(${s / 160})`}><PaperPath d={BALLOON} color="#9C9FDD" /></g>
              </g>
            </g>
          </>
        )}
      </svg>
      <Osi size={osi} mood={ART_MOOD[plan]} style={{ position: "absolute", left: ox, top: oy - 10 * k }} />
      <svg className="plan-art-layer" width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
        <g transform={`translate(${ox} ${oy}) scale(${k})`}>
          {plan === "free" && (
            <>
              <PaperPath d={NIGHTCAP} color="#1F2F45" />
              <PaperPath d={NIGHTCAP_CUFF} color={CREAM} lift={1.5} />
              <PaperPath d={POMPOM} color={BUTTER} lift={1.5} />
            </>
          )}
          {plan === "smart" && (
            <>
              <PaperPath d={BAND} color={INK} lift={1.5} />
              <PaperPath d={BOARD} color="#2E2D2B" lift={2.5} />
              <path d="M100 12L150 18" stroke={BUTTER} strokeWidth={3} strokeLinecap="round" />
              <g transform="translate(150 18)">
                <g className="plan-swing"><path d={TASSEL} fill={BUTTER} /></g>
              </g>
            </>
          )}
        </g>
        {/* облачко с числом сообщений в день */}
        <g transform={`translate(0 ${s * 0.04})`}>
          <g className="plan-float">
            <PaperPath d={bubble} color={CREAM} lift={1.5} />
            <text x={bw / 2} y={bh / 2 + 0.5} textAnchor="middle" dominantBaseline="central" fontSize={15} fontWeight={800} fill={INK}>{label}</text>
          </g>
        </g>
      </svg>
      {confetti.map((c, i) => (
        <Cutout key={i} kind="spark" flat size={r * 2} seed={50 + i} color={c} className="plan-conf" style={{ left: spots[i][0] - r, top: spots[i][1] - r, animationDelay: `${-i * 0.66}s` }} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- окно с подписками

let opened: Promise<void> | null = null;

/** Окно подписок. reason — почему показали («В бесплатном плане — один проект.»). */
export function showPlans(reason?: string): Promise<void> {
  // лимит ловят и экран, и сервер — второе окно поверх первого не нужно
  if (opened) return opened;
  opened = openSheet<void>((close) => <PlansSheet reason={reason} close={() => close()} />, { wide: true }).then(() => { opened = null; });
  return opened;
}

function PlansSheet({ reason, close }: { reason?: string; close: () => void }) {
  return (
    <div className="plans-sheet">
      <SheetHeader title={tr("Подписка")} close={close} />
      {reason && (
        <Card color="var(--paper-deep)" seed={41} lift={2} padding="10px 16px 10px 10px" className="plans-reason appear">
          <Osi size={58} mood="worried" />
          <b>{reason}</b>
        </Card>
      )}
      <PlanCards onPicked={close} />
    </div>
  );
}

/** Три карточки тарифов с кнопками. Используется в окне, в настройках и при первом входе. */
export function PlanCards({ onPicked, firstRun = false }: { onPicked?: () => void; firstRun?: boolean }): ReactNode {
  const s = useStore();
  const [busy, setBusy] = useState<Plan | null>(null);
  const cur = Plans.current;
  const p = s.profile;
  const lifetime = p?.planLifetime === true;

  const pick = async (plan: Plan) => {
    if (busy) return;
    if (plan === "free") {
      // платную подписку отменяют там, где оформили: на сайте — в портале Stripe
      if (!firstRun && Plans.fromWeb) {
        if (await confirm(tr("Подписку отменяют в разделе «Управлять подпиской». Она продолжит действовать до конца оплаченного месяца."), { action: tr("Открыть"), danger: false })) await manage();
        return;
      }
      if (!firstRun && Plans.fromStore) {
        toast(tr("Подписка оформлена в App Store или Google Play — отменить её можно там же, где оформляли."));
        return;
      }
      if (!firstRun && Plans.current !== "free" && !(await confirm(tr("Перейти на бесплатный план?"), { action: tr("Перейти"), danger: false }))) return;
      setBusy("free");
      try {
        await Plans.choose("free");
        onPicked?.();
      } catch (e) {
        toast(tr("Не получилось: {0}", [errText(e)]), "error");
      } finally {
        setBusy(null);
      }
      return;
    }
    if (Plans.fromStore) {
      toast(tr("Подписка оформлена в App Store или Google Play — сменить её можно там же, где оформляли."));
      return;
    }
    setBusy(plan);
    try {
      await Plans.checkout(plan); // уводит на страницу оплаты Stripe
    } catch (e) {
      toast(tr("Не получилось открыть оплату: {0}", [errText(e)]), "error");
      setBusy(null);
    }
  };

  const manage = async () => {
    try { await Plans.manage(); } catch (e) { toast(tr("Не получилось: {0}", [errText(e)]), "error"); }
  };

  return (
    <div className="plans">
      <div className="plans-grid">
        {(["smart", "joy", "free"] as Plan[]).map((plan, i) => (
          <div key={plan} className="appear" style={{ animationDelay: `${i * 70}ms` }}>
            <PlanCard
              plan={plan}
              current={!firstRun && plan === cur}
              lifetime={lifetime && plan === cur}
              until={plan === cur && !lifetime ? p?.planUntil ?? null : null}
              busy={busy === plan}
              // пожизненный тариф не меняется
              onPick={lifetime || (!firstRun && plan === cur) ? undefined : () => void pick(plan)}
            />
          </div>
        ))}
      </div>
      <p className="plans-note">
        {tr("Подписка продлевается каждый месяц, пока ты её не отменишь. Отменить можно в любой момент — она продолжит действовать до конца оплаченного месяца. Оплата картой, Apple Pay или Google Pay через Stripe.")}
        {" "}
        <a href={`/${L.code === "en" ? "" : L.code + "/"}terms/`} target="_blank" rel="noreferrer">{tr("Пользовательское соглашение")}</a>
        {" · "}
        <a href={`/${L.code === "en" ? "" : L.code + "/"}privacy/`} target="_blank" rel="noreferrer">{tr("Политика конфиденциальности")}</a>
      </p>
      {!firstRun && Plans.fromWeb && (
        <div className="plans-manage"><Button icon="card" onClick={() => void manage()}>{tr("Управлять подпиской")}</Button></div>
      )}
    </div>
  );
}

function PlanCard({ plan, current, lifetime, until, busy, onPick }: { plan: Plan; current: boolean; lifetime: boolean; until: Date | null; busy: boolean; onPick?: () => void }) {
  const status = lifetime ? tr("Твой план · навсегда") : current ? (until ? tr("Твой план · до {0}", [fmtDay(until)]) : tr("Твой план")) : null;
  // наклейка «Твой план»: читается на любом листе
  const sticker = plan === "joy" ? INK : BUTTER;
  return (
    <Card color={Plans.color(plan)} seed={60 + PLANS.indexOf(plan)} lift={plan === "smart" ? 5 : 3} padding="16px 18px" className={`plan-card plan-${plan}${current ? " current" : ""}`}>
      <div className="plan-head">
        <div className="plan-head-text">
          <h3>{Plans.name(plan)}</h3>
          <div className="plan-price">
            <b>{Plans.price(plan)}</b>
            {plan !== "free" && <span>{tr(" / мес")}</span>}
          </div>
          <Collapse open={status != null}>
            <div className="plan-sticker-wrap">
              <span className="plan-sticker" style={{ background: sticker, color: plan === "joy" ? CREAM : INK, "--sticker-shade": shade(sticker, 0.18) } as CSSProperties}>
                {lifetime && <Cutout kind="star" size={13} seed={3} color={ORANGE} flat />}
                {status}
              </span>
            </div>
          </Collapse>
        </div>
        <PlanArt plan={plan} size={104} />
      </div>
      <ul className="plan-features">
        {Plans.features(plan).map((f) => (
          <li key={f}>
            <Cutout kind="spark" size={12} seed={f.length} color={plan === "smart" ? BUTTER : ORANGE} flat />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Collapse open={!!onPick}>
        <div className="plan-pick">
          <Button expand busy={busy} disabled={!onPick} color={plan === "smart" ? INK : plan === "joy" ? "orange" : null} onClick={onPick}>
            {plan === "free" ? tr("Остаться бесплатно") : tr("Выбрать за {0}", [Plans.price(plan)])}
          </Button>
        </div>
      </Collapse>
    </Card>
  );
}

/** Текст ошибки функции store (stripe_checkout / stripe_portal). */
async function stripeErr(error: unknown, data: unknown): Promise<string> {
  let code = (data as { error?: string } | null)?.error;
  // supabase-js кладёт тело ответа с ошибкой в error.context
  const ctx = (error as { context?: Response } | null)?.context;
  if (!code && ctx && typeof ctx.json === "function") { try { code = (await ctx.clone().json())?.error; } catch { /* не JSON */ } }
  if (code === "store_sub") return tr("Подписка оформлена в App Store или Google Play — сменить её можно там же, где оформляли.");
  if (code === "lifetime") return tr("У тебя подписка навсегда — платить не нужно.");
  if (code === "no_customer") return tr("Подписка на сайте не найдена.");
  return code ?? errText(error);
}

// ---------------------------------------------------------------- спасибо за подписку

/** Окно после оплаты: довольный Оси благодарит за поддержку. */
export const showPlanThanks = (plan: Plan): Promise<void> =>
  openSheet<void>((close) => <PlanThanks plan={plan} close={() => close()} />).then(() => undefined);

function PlanThanks({ plan, close }: { plan: Plan; close: () => void }) {
  return (
    <div className="plans-thanks">
      <div className="plans-thanks-art" aria-hidden="true">
        <Cutout kind="star" size={34} seed={5} color={BUTTER} className="c1" />
        <Cutout kind="spark" size={26} seed={9} color={ORANGE} className="c2" />
        <Cutout kind="ring" size={24} seed={2} color="#9C9FDD" className="c3" />
        <Cutout kind="spark" size={18} seed={7} color={BUTTER} className="c4" />
        <div className="osi"><PlanArt plan={plan} size={160} /></div>
      </div>
      <h2>{tr("Спасибо за поддержку!")}</h2>
      <p>{tr("«{0}» уже с тобой. Теперь мы сможем болтать больше — {1} сообщений в день. Пиши, диктуй, спрашивай: я рядом.", [Plans.name(plan), Plans.osiPerDay(plan)])}</p>
      <small>{tr("Письмо с подтверждением уже летит на твою почту.")}</small>
      <Button expand color="orange" onClick={close}>{tr("Ура!")}</Button>
    </div>
  );
}

// ---------------------------------------------------------------- первый вход

/** Экран выбора подписки — только один раз, при первом входе. */
export function PlanChoiceScreen({ onDone }: { onDone: () => void }): ReactNode {
  return (
    <main className="plans-first">
      <div className="plans-first-art" aria-hidden>
        <Cutout kind="star" size={38} seed={4} color={BUTTER} className="a" />
        <Cutout kind="ring" size={30} seed={8} color="#9C9FDD" className="b" />
        <Osi size={124} mood="excited" />
      </div>
      <h1>{tr("Выбери подписку")}</h1>
      <p className="plans-first-sub">{tr("Начать можно бесплатно, а сменить план — в любой момент в настройках.")}</p>
      <PlanCards firstRun onPicked={onDone} />
    </main>
  );
}
