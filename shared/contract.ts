export type HealthResponse = { status: "ok" };

export type Role = "fan" | "admin";
export type User = { id: string; name: string; email: string; role: Role };
export type LoginRequest = { email: string; password: string };
export type SignupRequest = LoginRequest & { name: string };
export type AuthResponse = { token: string; user: User };
