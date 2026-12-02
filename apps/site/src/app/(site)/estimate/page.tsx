import { Section } from "@myst-os/ui";
import { EstimateRequestForm } from "@/components/EstimateRequestForm";
import { pricingEstimatorNotes } from "@/lib/pricing-estimator-notes";

export const metadata = {
  title: "Schedule an estimate",
};

function normalizeStringList(value: string | string[] | undefined): string[] {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const entry of raw) {
    const parts = entry
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (!out.includes(part)) out.push(part);
    }
  }
  return out;
}

export default async function EstimatePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedSearchParams = (await searchParams) ?? {};
  const intent =
    typeof resolvedSearchParams["intent"] === "string"
      ? resolvedSearchParams["intent"].trim().toLowerCase()
      : "";
  const context =
    intent.includes("contract") || intent.includes("construction")
      ? "contractor"
      : "default";
  const initialServices = normalizeStringList(resolvedSearchParams["services"]);

  const initialNotes = pricingEstimatorNotes(resolvedSearchParams);

  return (
    <Section className="public-page">
      <div className="public-booking mx-auto grid w-full max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
        <header className="public-page-intro space-y-3">
          <p className="public-eyebrow">Let’s take a closer look</p>
          <h1 className="font-display text-display text-primary-800">
            Request an on-site estimate
          </h1>
          <p className="text-body text-neutral-600">
            Choose a preferred date/time window and we’ll follow up to confirm
            the exact time.
          </p>
        </header>
        <EstimateRequestForm
          context={context}
          initialServices={initialServices}
          initialNotes={initialNotes}
        />
      </div>
    </Section>
  );
}
