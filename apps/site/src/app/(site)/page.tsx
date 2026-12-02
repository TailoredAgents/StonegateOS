import Image from "next/image";
import { LOAD_TIERS } from "@/lib/pricing-estimator";
import Link from "next/link";
import { allAreas, allServices } from "contentlayer/generated";
import {
  ArrowRight,
  Bath,
  Building2,
  Hammer,
  Sofa,
  Truck,
  WashingMachine,
  type LucideIcon,
} from "lucide-react";
import { HomeQuoteHero as HeroV2 } from "@/components/HomeQuoteHero";
import { createPageMetadata } from "@/lib/metadata";
import { DEFAULT_LEAD_SERVICE_OPTIONS } from "@/lib/lead-services";
import { HOME_TESTIMONIALS } from "@/lib/home-reviews";
import styles from "@/components/HomePage.module.css";

const homeFaqs = [
  {
    question: "How does your No-Surprise Pricing Policy work?",
    answer:
      "We confirm exactly what is included before work begins. If additional items are added, we provide an updated quote first and only proceed after your approval.",
  },
  {
    question: "Do you offer same-day junk removal?",
    answer:
      "Yes. Same-day appointments are often available based on route capacity and scope.",
  },
  {
    question: "What areas do you serve?",
    answer:
      "For half-load and larger jobs, we cover up to 25 miles from Woodstock, GA. For minimum-pickup to quarter-load jobs, coverage is up to 15 miles.",
  },
  {
    question: "Do you charge travel fees?",
    answer: "No travel fees are charged in our core service area.",
  },
  {
    question: "Are your crews licensed and insured?",
    answer: "Yes. Stonegate operates with licensed and insured crews.",
  },
  {
    question: "Can I book online?",
    answer:
      "Yes. Enter your job details, name, and mobile number to see your estimate, then choose whether to book online.",
  },
];

export const metadata = createPageMetadata("home");

const serviceIcons: Record<string, LucideIcon> = {
  "single-item": Truck,
  furniture: Sofa,
  appliances: WashingMachine,
  "construction-debris": Hammer,
  "hot-tub": Bath,
  "commercial-services": Building2,
};

const additionalResults = [
  {
    title: "Living Area Cleanout",
    description:
      "Household debris and scattered items cleared for a move-ready room.",
    before: "/images/gallery/customer/living-before-02.jpg",
    after: "/images/gallery/customer/living-after-02.jpg",
  },
  {
    title: "Bedroom Debris Removal",
    description:
      "Single-room cleanup completed with a final sweep before departure.",
    before: "/images/gallery/customer/bedroom-before-03.jpg",
    after: "/images/gallery/customer/bedroom-after-03.jpg",
  },
];

export default function HomePage() {
  const googleReviewsUrl =
    process.env["NEXT_PUBLIC_GOOGLE_BUSINESS_PROFILE_URL"]?.trim() ||
    "https://www.google.com/maps/place/Stonegate+Junk+Removal/@34.1041655,-84.462036,10z/data=!4m8!3m7!1s0x2077851b6c5fd83:0xddcf0b747e40a4ee!8m2!3d34.1041654!4d-84.462036!9m1!1b1!16s%2Fg%2F11yvx_5c88";
  const serviceContent = new Map(
    allServices.map((service) => [service.slug, service]),
  );
  const services = [
    ...DEFAULT_LEAD_SERVICE_OPTIONS.map((service) => ({
      ...service,
      description:
        serviceContent.get(service.slug)?.short ?? service.description,
    })),
    {
      slug: "commercial-services",
      title: "Commercial Services",
      description:
        "Storefronts, office parks, HOA amenities, and shared spaces",
    },
  ];
  const areas = allAreas
    .filter((area) => area.slug !== "index")
    .sort((a, b) => a.title.localeCompare(b.title));
  const faqStructuredData = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: homeFaqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };

  return (
    <div className={styles["page"]}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqStructuredData) }}
      />
      <HeroV2 googleReviewsUrl={googleReviewsUrl} />
      <div className={styles["container"]}>
        <section
          className={styles["process"]}
          aria-labelledby="process-heading"
        >
          <h2 id="process-heading">How your pickup works</h2>
          <ol>
            <li>
              <span>01</span>
              <h3>Tell us what to remove</h3>
              <p>Answer a few questions and add photos if you have them.</p>
            </li>
            <li>
              <span>02</span>
              <h3>Review your estimate</h3>
              <p>
                Enter your name and mobile number to see your estimate. We
                confirm the final price before loading.
              </p>
            </li>
            <li>
              <span>03</span>
              <h3>Book your pickup</h3>
              <p>
                Choose an available slot online. Our crew hauls and finishes
                with a final walkthrough.
              </p>
            </li>
          </ol>
        </section>

        <section
          className={styles["section"]}
          aria-labelledby="home-pricing-heading"
        >
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>Example pricing</p>
              <h2 id="home-pricing-heading">What might your pickup cost?</h2>
              <p>
                Example ranges based on trailer space. Add-ons, access, and
                material can affect the total. You approve the final price
                before loading.
              </p>
            </div>
            <Link href="/pricing" className={styles["textLink"]}>
              Try the price calculator{" "}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <dl className={styles["priceExamples"]}>
            {LOAD_TIERS.map((tier) => (
              <div key={tier.id}>
                <dt>{tier.label}</dt>
                <dd>
                  ${tier.min}–${tier.max}
                </dd>
              </div>
            ))}
          </dl>
          <div className={styles["simplePromises"]}>
            <p>
              <strong>Adding extra items:</strong> We update your estimate and
              ask for approval before removing them.
            </p>
            <p>
              <strong>Careful handling:</strong> Our licensed and insured crew
              protects your floors, walls, and walkways.
            </p>
          </div>
        </section>

        <section
          className={styles["section"]}
          aria-labelledby="services-heading"
        >
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>What we remove</p>
              <h2 id="services-heading">Furniture, appliances &amp; more</h2>
              <p>
                From rubbish removal to full cleanouts, Stonegate builds each
                visit around your space and schedule with clear, upfront
                estimates.
              </p>
            </div>
            <Link className={styles["textLink"]} href="/services">
              Explore services <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <div className={styles["services"]}>
            {services.map((service) => {
              const Icon = serviceIcons[service.slug] ?? Truck;
              const commercial = service.slug === "commercial-services";
              return (
                <article className={styles["service"]} key={service.slug}>
                  <Icon size={28} aria-hidden="true" />
                  <div>
                    <h3>{service.title}</h3>
                    <p>{service.description}</p>
                    <Link
                      className={styles["textLink"]}
                      href={
                        commercial
                          ? "/contact?type=commercial"
                          : `/services/${service.slug}`
                      }
                    >
                      {commercial ? "Request commercial quote" : "Learn more"}
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section
          id="our-work"
          className={styles["section"]}
          style={{ scrollMarginTop: 100 }}
          aria-labelledby="work-heading"
        >
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>Our completed jobs</p>
              <h2 id="work-heading">Before &amp; after our pickups</h2>
              <p>
                Real before-and-after results from recent residential cleanouts.
              </p>
            </div>
            <Link href="/gallery" className={styles["textLink"]}>
              View the gallery <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <div className={styles["workGrid"]}>
            {additionalResults.map((result) => (
              <article key={result.title}>
                <div className={styles["workPhotos"]}>
                  {[
                    { label: "Before", src: result.before },
                    { label: "After", src: result.after },
                  ].map((photo) => (
                    <div
                      key={photo.label}
                      className={styles["comparisonImage"]}
                    >
                      <Image
                        src={photo.src}
                        alt={`${result.title}, ${photo.label.toLowerCase()} pickup`}
                        fill
                        sizes="(min-width: 1280px) 290px, (min-width: 541px) 24vw, 46vw"
                        quality={70}
                      />
                      <span className={styles["photoLabel"]}>
                        {photo.label}
                      </span>
                    </div>
                  ))}
                </div>
                <h3>{result.title}</h3>
                <p>{result.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section
          className={styles["section"]}
          aria-labelledby="reviews-heading"
        >
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>From our customers</p>
              <h2 id="reviews-heading">What our customers say</h2>
            </div>
            <a
              className={styles["textLink"]}
              href={googleReviewsUrl}
              target="_blank"
              rel="noreferrer"
            >
              Read Google reviews <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <div className={styles["reviews"]}>
            {HOME_TESTIMONIALS.map((review) => (
              <figure key={review.name}>
                <blockquote>“{review.quote}”</blockquote>
                <figcaption>
                  <strong>{review.name}</strong>
                  {review.location}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section className={styles["section"]} aria-labelledby="faq-heading">
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>
                Pricing, pickup &amp; coverage
              </p>
              <h2 id="faq-heading">Frequently asked junk removal questions</h2>
              <p>Straight answers about pricing, service area, and booking.</p>
            </div>
          </div>
          <div className={styles["faqGrid"]}>
            {homeFaqs.map((faq) => (
              <details className={styles["faq"]} key={faq.question}>
                <summary>{faq.question}</summary>
                <p>{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={styles["section"]} aria-labelledby="areas-heading">
          <div className={styles["sectionHeader"]}>
            <div>
              <p className={styles["eyebrow"]}>
                Locally owned in Woodstock, GA · Established November 2025
              </p>
              <h2 id="areas-heading">Serving North Metro communities</h2>
              <p>
                We cover up to 25 miles from Woodstock for half-load jobs and
                larger, and up to 15 miles for minimum-pickup and quarter-load
                jobs. No travel fees in our core service area.
              </p>
            </div>
            <Link href="/areas" className={styles["textLink"]}>
              View all areas <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <div className={styles["areas"]}>
            {areas.slice(0, 6).map((area) => (
              <Link href={`/areas/${area.slug}`} key={area.slug}>
                {area.city || area.title}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
