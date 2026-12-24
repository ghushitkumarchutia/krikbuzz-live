declare module "web-push" {
  export function generateRequestDetails(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: {
      TTL: number;
      urgency: "high";
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
    },
  ): { headers: Record<string, string | number>; body: Buffer };
  export function generateVAPIDKeys(): {
    publicKey: string;
    privateKey: string;
  };
}
