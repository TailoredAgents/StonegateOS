import { TeamMutationFailure } from "@/lib/team-mutation";
import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/metadata.min.json";
export function normalizePhone(value: string): string {
  const phone = parsePhoneNumberFromString(value, "US", metadata);
  if (!phone?.isValid())
    throw new TeamMutationFailure(
      "invalid",
      "Enter a valid receiving mobile number.",
    );
  return phone.number;
}
