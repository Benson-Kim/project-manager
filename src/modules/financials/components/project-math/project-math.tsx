"use client";

import { type ComponentType, type FormEvent, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button-styles";
import { PageHeader } from "@/components/ui/page-header";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { currencyOrNone, currencySymbol, NO_CURRENCY } from "@/lib/currency/currencies";
import { actions, app, errors } from "@/lib/messages/common";
import { financials } from "@/lib/messages/financials";
import { saveProjectMathStateAction } from "../../actions";
import { formatNumber } from "../../calc/project-format";
import type { ProjectMathState } from "../../schemas/project-math-state";
import { QuickCalculator, type QuickCalculatorHandle } from "../quick-calculator";
import { useCurrencies } from "../use-currencies";
import { BusinessCaseCard } from "./business-case-card";
import type { CardProps, Category, LiveProjectData, UseValue } from "./card-ui";
import { CashFlowCard } from "./cash-flow-card";
import { CostCard } from "./cost-card";
import { DurationCard } from "./duration-card";
import { EarnedValueCard } from "./earned-value-card";
import { EstimateCard } from "./estimate-card";
import { ForecastCard } from "./forecast-card";
import { PercentCard } from "./percent-card";
import { ResourceCard } from "./resource-card";
import { RiskCard } from "./risk-card";

const M = financials.projectMath;

type Filter = Category | "all";

const FILTERS: Filter[] = ["all", "evm", "estimate", "risk", "time", "money"];

const DEFAULT_CURRENCY = "USD";
const CURRENCIES = [DEFAULT_CURRENCY, "CAD", "EUR", "GBP"];

const CARDS: { key: string; category: Category; Card: ComponentType<CardProps> }[] = [
  { key: "earned-value", category: "evm", Card: EarnedValueCard },
  { key: "estimate", category: "estimate", Card: EstimateCard },
  { key: "risk", category: "risk", Card: RiskCard },
  { key: "duration", category: "time", Card: DurationCard },
  { key: "resource", category: "time", Card: ResourceCard },
  { key: "forecast", category: "time", Card: ForecastCard },
  { key: "cost", category: "estimate", Card: CostCard },
  { key: "business-case", category: "money", Card: BusinessCaseCard },
  { key: "cash-flow", category: "money", Card: CashFlowCard },
  { key: "percent", category: "money", Card: PercentCard },
];

interface ProjectMathProps {
  projectId: number;
  currency: string;
  /** Days nobody works, "YYYY-MM-DD", for the cards that count working days. */
  nonWorkingDays: readonly string[];
  /** Viewer's calendar today ("YYYY-MM-DD") from the server, avoiding hydration drift. */
  today?: string;
  saved: { state: ProjectMathState | null; rowVer: number | null };
  canSave: boolean;
  /** The project's live figures (earned value, logged hours, the risk register). */
  live?: LiveProjectData | null;
}

/**
 * The project math cards, filtered by category and priced in a picked currency
 * that starts as the project's. "→ Calculator" types a result into the quick
 * calculator's sum. Save keeps the figures for the project; they come back on
 * the next visit.
 */
export function ProjectMath({
  projectId,
  currency: projectCurrency,
  nonWorkingDays,
  today,
  saved,
  canSave,
  live = null,
}: ProjectMathProps) {
  const calculator = useRef<QuickCalculatorHandle>(null);
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const start = projectCurrency === NO_CURRENCY ? DEFAULT_CURRENCY : projectCurrency;
  const [currency, setCurrency] = useState(saved.state?.currency || start);
  const [added, setAdded] = useState<string[]>(saved.state?.added ?? []);
  const base = CURRENCIES.includes(start) ? CURRENCIES : [start, ...CURRENCIES];
  const currencies = [...new Set([...base, ...added, currency])];
  const symbol = currencySymbol(currency);
  const otherCurrencies = useCurrencies().filter((item) => !currencies.includes(item.code));

  const router = useRouter();
  const [fromServerSaved, setFromServerSaved] = useState(saved);
  const [startCards, setStartCards] = useState(saved.state?.cards ?? {});
  const [round, setRound] = useState(0);
  const values = useRef<Record<string, unknown>>({ ...startCards });
  const seeded = useRef<Record<string, boolean>>({});
  const valuesEpoch = useRef(0);
  const [dirty, setDirty] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [rowVer, setRowVer] = useState(saved.rowVer);
  const [conflict, setConflict] = useState(false);
  const [saving, startSaving] = useTransition();

  if (fromServerSaved !== saved) {
    setFromServerSaved(saved);
    if (reloading || !dirty) {
      setRowVer(saved.rowVer);
      setDirty(false);
      setReloading(false);
      setConflict(false);
      setCurrency(saved.state?.currency || start);
      setAdded(saved.state?.added ?? []);
      setStartCards(saved.state?.cards ?? {});
      setRound((previous) => previous + 1);
    }
  }

  const addCurrency = (value: string) => {
    const code = currencyOrNone(value);
    if (code === NO_CURRENCY || currencies.includes(code)) return;
    setDirty(true);
    setAdded((prev) => [...prev, code]);
    setCurrency(code);
  };

  const pickCurrency = (code: string) => {
    if (code !== currency) setDirty(true);
    setCurrency(code);
  };

  const use: UseValue = (value, label, display) => {
    if (value === null || !Number.isFinite(value)) return;
    calculator.current?.enter(value);
    toast({ variant: "info", title: M.sent(label, display ?? formatNumber(value)) });
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startSaving(async () => {
      try {
        const cards = valuesEpoch.current === round ? values.current : startCards;
        const result = await saveProjectMathStateAction({
          projectId,
          state: { currency, added, cards },
          rowVer,
        });
        if (result.ok) {
          setRowVer(result.data.rowVer);
          setDirty(false);
          setConflict(false);
          notifySaved();
          toast({ variant: "success", title: M.saved });
        } else {
          const isConflict = result.error.code === "CONFLICT";
          setConflict(isConflict);
          toast({ variant: "error", title: isConflict ? M.conflict : result.error.message });
        }
      } catch {
        toast({ variant: "error", title: errors.INTERNAL });
      }
    });
  };

  const reloadSaved = () => {
    setConflict(false);
    setReloading(true);
    router.refresh();
  };

  const resetCards = () => {
    const nextRound = round + 1;
    values.current = {};
    seeded.current = {};
    valuesEpoch.current = nextRound;
    setDirty(true);
    setStartCards({});
    setRound(nextRound);
    toast({ variant: "info", title: M.resetDone });
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4 overflow-x-clip pb-8">
      <PageHeader
        title={M.title}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <QuickCalculator ref={calculator} />
            {canSave ? (
              <form onSubmit={save} className="flex flex-wrap gap-2">
                {conflict ? (
                  <button
                    type="button"
                    disabled={reloading}
                    onClick={reloadSaved}
                    className={buttonClass("secondary")}
                  >
                    {app.retry}
                  </button>
                ) : null}
                <button type="button" onClick={resetCards} className={buttonClass("secondary")}>
                  {M.reset}
                </button>
                <button type="submit" disabled={saving} className={buttonClass("primary")}>
                  {actions.save}
                </button>
              </form>
            ) : null}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={M.filters} className="flex flex-wrap gap-1">
          {FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
              className={buttonClass(filter === option ? "primary" : "secondary")}
            >
              {option === "all" ? M.all : M.categories[option]}
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label={M.currency}
          className="ml-auto flex min-w-0 flex-wrap gap-1 max-sm:ml-0"
        >
          {currencies.map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={currency === code}
              onClick={() => pickCurrency(code)}
              className={buttonClass(currency === code ? "primary" : "secondary")}
            >
              {code}
            </button>
          ))}
          <select
            aria-label={M.addCurrency}
            value=""
            onChange={(event) => addCurrency(event.target.value)}
            // A select is as wide as its longest option; its own label is all it needs to show.
            className={`${buttonClass("secondary")} w-36 max-w-full`}
          >
            <option value="">{M.addCurrency}</option>
            {otherCurrencies.map((item) => (
              <option key={item.code} value={item.code}>
                {item.code} — {item.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {CARDS.map(({ key, category, Card }) => (
          <div key={key} className="min-w-0" hidden={filter !== "all" && filter !== category}>
            <Card
              key={round}
              onUse={use}
              currency={symbol}
              nonWorkingDays={nonWorkingDays}
              live={live}
              today={today}
              initial={startCards[key]}
              onChange={(cardValues) => {
                if (valuesEpoch.current !== round) {
                  values.current = { ...startCards };
                  seeded.current = {};
                  valuesEpoch.current = round;
                }
                const previous = values.current[key];
                values.current[key] = cardValues;
                if (seeded.current[key]) {
                  if (JSON.stringify(previous) !== JSON.stringify(cardValues)) {
                    setDirty(true);
                  }
                } else {
                  seeded.current[key] = true;
                }
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
