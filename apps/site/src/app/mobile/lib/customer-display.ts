export type CustomerProperty = {
  id: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  postalCode: string;
};
export type MobileCustomer = {
  id: string;
  name: string;
  phone?: string | null;
  phoneE164?: string | null;
  email?: string | null;
  properties?: CustomerProperty[];
};
export function incompleteCustomerName(name: string): boolean {
  return (
    !name.trim() ||
    /^(unknown( contact)?|quote[-_ :]|customer[-_ :]?[0-9a-f]{8})/i.test(
      name.trim(),
    )
  );
}
export function customerLabel(customer: MobileCustomer): string {
  return incompleteCustomerName(customer.name)
    ? customer.phoneE164 ||
        customer.phone ||
        customer.email ||
        "Customer name needed"
    : customer.name;
}
export function propertyNeedsReview(property: CustomerProperty): boolean {
  return (
    !property.addressLine1.trim() ||
    /unknown|pending|not provided|^tbd$/i.test(property.addressLine1) ||
    !property.city.trim() ||
    !property.postalCode.trim() ||
    property.postalCode === "00000"
  );
}
export function propertyLabel(property: CustomerProperty): string {
  return propertyNeedsReview(property)
    ? "Address needs review"
    : [
        property.addressLine1,
        property.addressLine2,
        property.city,
        property.state,
        property.postalCode,
      ]
        .filter(Boolean)
        .join(", ");
}
