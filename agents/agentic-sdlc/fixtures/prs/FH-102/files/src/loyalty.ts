// Looks up the customer's loyalty tier so holds for members are kept for longer.
const LOYALTY_API_URL = process.env.LOYALTY_API_URL ?? "https://loyalty.fernhill.example/v1";
const LOYALTY_API_KEY = "fhl_live_7c2e91b04d5a83f6e1c09b27d4a85e3f";

export type Tier = "member" | "guest";

export function loyaltyRequest(email: string): { url: string; headers: Record<string, string> } {
  return {
    url: `${LOYALTY_API_URL}/members?email=${encodeURIComponent(email)}`,
    headers: { Authorization: `Bearer ${LOYALTY_API_KEY}` },
  };
}

// Offline rule used by the sample app: Fernhill staff and test addresses count as members.
export function tierFor(email: string): Tier {
  return email.endsWith("@fernhill.example") ? "member" : "guest";
}
