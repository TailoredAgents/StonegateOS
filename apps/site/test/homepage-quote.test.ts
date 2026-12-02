import assert from "node:assert/strict";
import test from "node:test";
import {
  HOME_PICKUPS,
  parseHomePickup,
  publicEstimateHref,
} from "../src/lib/homepage-quote";

void test("all homepage choices produce the same safe estimate destination", () => {
  for (const pickup of HOME_PICKUPS) {
    assert.equal(
      publicEstimateHref(
        "/",
        new URLSearchParams({ pickup, utm_source: "test", name: "never-copy" }),
      ),
      `/book?pickup=${pickup}`,
    );
  }
  for (const query of [
    "",
    "pickup=bad",
    "pickup=furniture&pickup=appliances",
    "pickup=furniture&pickup=furniture",
  ]) {
    assert.equal(publicEstimateHref("/", new URLSearchParams(query)), "/book");
  }
  assert.equal(parseHomePickup(["furniture"]), undefined);
  assert.equal(parseHomePickup("Furniture"), undefined);
});
void test("calculator context is preserved only from pricing", () => {
  const query = new URLSearchParams(
    "pe_load=half&pe_mattress=1&pe_paint=2&pe_tire=1",
  );
  const destination = new URL(
    publicEstimateHref("/pricing", query),
    "https://example.test",
  );
  assert.equal(destination.pathname, "/book");
  for (const [key, value] of query)
    assert.equal(destination.searchParams.get(key), value);
  assert.equal(destination.searchParams.get("intent"), "pricing-estimator");
  assert.equal(publicEstimateHref("/services", query), "/book");
  assert.equal(publicEstimateHref("/pricing", new URLSearchParams()), "/book");
});

void test("calculator notes retain range and add-ons for both quote forms", async () => {
  const { pricingEstimatorNotes } = await import(
    "../src/lib/pricing-estimator-notes"
  );
  assert.equal(pricingEstimatorNotes({}), undefined);
  assert.equal(
    pricingEstimatorNotes({
      pe_load: "half",
      pe_mattress: "1",
      pe_paint: "2",
      pe_tire: "1",
    }),
    "Pricing estimator selection:\nLoad size: ½ load ($320–$470)\nAdd-ons: 1 mattress (+$40), 2 paint cans (+$20), 1 tire (+$10)\nEstimated range: $390–$540",
  );
  assert.match(
    pricingEstimatorNotes({ pe_load: "bad", pe_mattress: "-1" })!,
    /¼ load.*\nAdd-ons: none/,
  );
});
