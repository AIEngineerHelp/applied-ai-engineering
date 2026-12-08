// Who may read what. Each document lists the groups allowed to read it; each user
// belongs to groups. A chunk is visible when the two lists overlap. In a company this
// mapping comes from the identity provider (Okta, Entra ID, Google Workspace groups);
// here the demo lets you sign in as one of six people.
//
// The filter is applied inside the database query, before ranking, never to the
// model's answer afterwards: text a user may not read must not reach the prompt at all.

export const ROLES = {
  guest: { label: "Guest", person: "A visitor to the public website", groups: ["public"] },
  employee: { label: "Employee", person: "Maya Lindqvist, Store associate", groups: ["public", "employee"] },
  hr: { label: "HR", person: "Nadia Brooks, HR business partner", groups: ["public", "employee", "hr"] },
  finance: { label: "Finance", person: "Arjun Mehta, Financial analyst", groups: ["public", "employee", "finance"] },
  sales: { label: "Sales", person: "Tomás Herrera, Wholesale account manager", groups: ["public", "employee", "sales"] },
  leadership: { label: "Leadership", person: "Gareth Ilunga, Chief Operating Officer", groups: ["public", "employee", "leadership", "finance"] },
} as const;

export type Role = keyof typeof ROLES;

export const isRole = (r: unknown): r is Role => typeof r === "string" && r in ROLES;

export const groupsFor = (role: Role): string[] => [...ROLES[role].groups];

/** The cache scope: two users share cached answers only if they can read exactly the same documents. */
export const scopeFor = (role: Role): string => groupsFor(role).sort().join(",");

export const canRead = (role: Role, access: string[]) => access.some((g) => (groupsFor(role) as string[]).includes(g));
