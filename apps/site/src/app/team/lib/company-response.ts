import { z } from "zod";
import { responseRecord } from "./response-detail";

const contactSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  primary: z.boolean(),
  general: z.boolean(),
  updatedAt: z.string(),
});
const companySchema = z.object({
  id: z.string(),
  name: z.string(),
  revision: z.number(),
  relationshipActive: z.boolean(),
  archivedAt: z.string().nullable(),
  ownerId: z.string().nullable(),
  lastActivityAt: z.string().nullable(),
  followUp: z.boolean(),
  contacts: z.array(contactSchema),
  portalAccepted: z.boolean(),
  portalSetupStarted: z.boolean(),
  portalEnabled: z.boolean(),
  portalSetupStatus: z.string(),
  portalLifecycle: z.string(),
  invitationPending: z.boolean(),
});
const companiesSchema = z.object({
  items: z.array(companySchema),
  page: z.object({ offset: z.number(), nextOffset: z.number().nullable() }),
  owners: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  outbound: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        body: z.string(),
        createdAt: z.string(),
      }),
    )
    .optional(),
  notes: z
    .array(
      z.object({
        id: z.string(),
        body: z.string(),
        createdAt: z.string(),
        author: z.string().nullable(),
      }),
    )
    .optional(),
  threads: z
    .array(
      z.object({
        id: z.string(),
        subject: z.string().nullable(),
        channel: z.string(),
        preview: z.string().nullable(),
        createdAt: z.string().nullable(),
        kind: z.string(),
      }),
    )
    .optional(),
});
export type CompanyContact = z.infer<typeof contactSchema>;
export type Company = z.infer<typeof companySchema>;
export type CompanyData = z.infer<typeof companiesSchema>;
export function readCompanyData(value: unknown): CompanyData {
  const parsed = companiesSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "The company list could not be read. Please refresh and try again.",
    );
  return parsed.data;
}
export function readCompanyItems(value: unknown): Company[] {
  const parsed = z
    .array(companySchema)
    .safeParse(responseRecord(value)["items"]);
  if (!parsed.success)
    throw new Error(
      "The company list could not be read. Please refresh and try again.",
    );
  return parsed.data;
}
