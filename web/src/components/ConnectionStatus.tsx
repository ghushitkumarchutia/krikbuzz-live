import { useEffect, useRef, useState } from "react";
import type { HealthResponse } from "../../../shared/contract.ts";
import { request } from "../services/api.ts";

const indicators = {
  Checking: "bg-amber-400",
  Connected: "bg-emerald-500",
  Unavailable: "bg-red-500",
};

export function ConnectionStatus() {
  const [status, setStatus] = useState<keyof typeof indicators>("Checking");
  const current = useRef<AbortController | null>(null);

  async function check() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const health = await request<HealthResponse>("health", {
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setStatus(health.status === "ok" ? "Connected" : "Unavailable");
    } catch {
      if (!controller.signal.aborted) setStatus("Unavailable");
    }
  }

  useEffect(() => {
    void check();
    const timer = setInterval(check, 30000);
    window.addEventListener("online", check);
    return () => {
      current.current?.abort();
      clearInterval(timer);
      window.removeEventListener("online", check);
    };
  }, []);

  return (
    <div className='flex items-center gap-2 text-xs font-medium text-grass sm:text-sm'>
      <span
        role='status'
        aria-label='API status'
        className='flex items-center gap-2'
      >
        <span className={`size-2 rounded-full ${indicators[status]}`} />
        {status}
      </span>
      {status === "Unavailable" && (
        <button
          type='button'
          className='cursor-pointer py-2 font-semibold underline underline-offset-4'
          onClick={() => {
            setStatus("Checking");
            void check();
          }}
        >
          Retry
        </button>
      )}
    </div>
  );
}
