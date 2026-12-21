declare module "web-push" {
  export function generateVAPIDKeys(): {
    publicKey: string;
    privateKey: string;
  };
}
