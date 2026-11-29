import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BadgeCheck, ShieldCheck, Star } from "lucide-react";
import { getPublicCompanyProfile } from "@/lib/company";
import { HOME_REVIEWS } from "@/lib/home-reviews";
import { HomeContactLinks, HomeQuoteStarter } from "./HomeQuoteStarter";
import styles from "./HomePage.module.css";

function HomeReview({
  quote,
  name,
  isExcerpt = false,
}: {
  quote: string;
  name: string;
  isExcerpt?: boolean;
}) {
  return (
    <figure className={styles["heroReview"]}>
      <blockquote>“{quote}”</blockquote>
      <figcaption>
        <strong>{name}</strong> · Google review{isExcerpt ? " (excerpt)" : ""}
      </figcaption>
    </figure>
  );
}

export function HomeQuoteHero({ googleReviewsUrl }: { googleReviewsUrl: string }) {
  const company = getPublicCompanyProfile();
  const rating =
    process.env["NEXT_PUBLIC_GOOGLE_REVIEW_RATING"]?.trim() || "5.0";
  const reviewCount =
    process.env["NEXT_PUBLIC_GOOGLE_REVIEW_COUNT"]?.trim() || "15";

  return (
    <section className={styles["hero"]} aria-labelledby="home-heading">
      <div className={styles["heroCopy"]}>
        <p className={styles["eyebrow"]}>
          Serving Woodstock &amp; North Metro Atlanta
        </p>
        <h1 id="home-heading" className={styles["headline"]}>
          Junk removal.
          <br />
          <em>We do the lifting.</em>
        </h1>
        <p className={styles["intro"]}>
          Furniture, appliances, and full cleanouts. You approve the final price
          before we load and haul.
        </p>
        <a
          className={styles["reviewLink"]}
          href={googleReviewsUrl}
          target="_blank"
          rel="noreferrer"
        >
          <Star size={17} fill="currentColor" aria-hidden="true" />
          <strong>{rating} / 5</strong>
          <span>· {reviewCount} Google reviews</span>
          <ArrowRight size={16} aria-hidden="true" />
        </a>
        <HomeReview
          quote={HOME_REVIEWS.sharon.quote}
          name={HOME_REVIEWS.sharon.name}
        />
        <HomeQuoteStarter />
        <HomeContactLinks
          phoneE164={company.phoneE164}
          phoneDisplay={company.phoneDisplay}
        />
      </div>
      <div className={styles["heroProof"]}>
        <HomeReview
          quote={HOME_REVIEWS.ashlyn.excerpt}
          name={HOME_REVIEWS.ashlyn.name}
          isExcerpt
        />
        <figure>
          <div className={styles["heroComparison"]}>
            {[
              {
                label: "Before",
                image: "/images/gallery/customer/garage-before-01.jpg",
                alt: "Garage before pickup, with boxes and household clutter",
              },
              {
                label: "After",
                image: "/images/gallery/customer/garage-after-01.jpg",
                alt: "The same garage after Stonegate removed the clutter",
              },
            ].map((photo) => (
              <div className={styles["comparisonImage"]} key={photo.label}>
                <Image
                  src={photo.image}
                  alt={photo.alt}
                  fill
                  sizes="(min-width: 900px) 700px, 540px"
                  quality={75}
                  priority
                />
                <span className={styles["photoLabel"]}>{photo.label}</span>
              </div>
            ))}
          </div>
          <figcaption className={styles["proofCaption"]}>
            <span>Garage cleanout: before &amp; after.</span>
            <Link href="#our-work">
              See our work <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </figcaption>
        </figure>
        <ul className={styles["trustStrip"]} aria-label="Our commitments">
          <li>
            <ShieldCheck aria-hidden="true" />
            <div>
              <strong>Licensed &amp; insured</strong>
              <span>Careful in-home handling.</span>
            </div>
          </li>
          <li>
            <BadgeCheck aria-hidden="true" />
            <div>
              <strong>No-Surprise Pricing</strong>
              <span>Approved before we haul.</span>
            </div>
          </li>
        </ul>
        <p className={styles["coverageNote"]}>
          No travel fees in our core service area. Same-day appointments depend
          on route capacity and scope.{" "}
          <Link href="/areas">
            Check coverage <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </p>
      </div>
    </section>
  );
}
