import { Section } from "@myst-os/ui";
import { LeadForm } from "@/components/LeadForm";
import { absoluteUrl } from "@/lib/metadata";
import { pricingEstimatorNotes } from "@/lib/pricing-estimator-notes";
import { parseHomePickup } from "@/lib/homepage-quote";

export const metadata = {
  title: "Junk removal quote request",
  description:
    "Request a junk removal estimate, then choose whether to book online, call, or get text follow-up.",
  alternates: { canonical: absoluteUrl("/book") },
  openGraph: {
    title: "Junk removal quote request",
    description:
      "Request a junk removal estimate, then choose whether to book online, call, or get text follow-up.",
    url: absoluteUrl("/book"),
    type: "website",
  },
};

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initialPickup = parseHomePickup(params["pickup"]);
  const initialNotes = pricingEstimatorNotes(params);
  return (
    <Section className="public-page">
      <div className="public-booking mx-auto grid w-full max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
        <header className="public-page-intro space-y-4">
          <p className="public-eyebrow">Your pickup, made simple</p>
          <h1 className="font-display text-display text-primary-800">
            See your junk removal estimate
          </h1>
          <p className="text-body text-neutral-600">
            Tell us about the job and enter your name and mobile number to see
            your estimate. You can then choose whether to book.
          </p>
          <ul className="space-y-2 text-sm text-neutral-600">
            <li>Full-service pickup (we do the lifting)</li>
            <li>Licensed & insured crews</li>
            <li>Text confirmation after booking</li>
            <li>Book online, call, or keep the quote for text follow-up</li>
          </ul>
        </header>

        <LeadForm
          key={initialPickup ?? "default"}
          requireName
          initialPickup={initialPickup}
          initialNotes={initialNotes}
        />
      </div>
    </Section>
  );
}
