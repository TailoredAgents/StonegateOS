export type OwnerApiOperation = {
  operation: string;
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  params: string[];
  query: string[];
  load: () => Promise<unknown>;
};
