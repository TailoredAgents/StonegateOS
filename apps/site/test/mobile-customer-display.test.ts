import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customerLabel,
  propertyNeedsReview,
} from "../src/app/mobile/lib/customer-display";

void test("incomplete names use contact information without changing stored data", () => {
  const customer = {
    id: "customer-one",
    name: "Unknown Contact",
    phone: "+12025550101",
  };
  assert.equal(customerLabel(customer), customer.phone);
  assert.equal(customer.name, "Unknown Contact");
  assert.equal(
    customerLabel({ ...customer, name: "Casey Customer" }),
    "Casey Customer",
  );
});
void test("placeholder addresses are unknown rather than confirmed outside the service area", () => {
  const property = {
    id: "property-one",
    addressLine1: "Unknown",
    city: "Unknown",
    state: "GA",
    postalCode: "00000",
  };
  assert.equal(propertyNeedsReview(property), true);
  assert.equal(
    propertyNeedsReview({
      ...property,
      addressLine1: "123 Main Street",
      city: "Woodstock",
      postalCode: "30188",
    }),
    false,
  );
});
