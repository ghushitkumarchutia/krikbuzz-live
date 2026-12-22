import { MatchCentre } from "./features/match/MatchCentre.tsx";
import { Auth } from "./features/auth/Auth.tsx";
import { useSession } from "./features/auth/session.ts";
import { LandingPage } from "./features/landing/LandingPage.tsx";

export default function App() {
  const { session, setSession, view, setView } = useSession();
  return (
    <>
      <LandingPage user={session?.user} onAccount={setView}>
        <MatchCentre session={session} login={() => setView("login")} />
      </LandingPage>
      {view && (
        <Auth
          initialView={view}
          session={session}
          onSession={setSession}
          onClose={() => setView(null)}
        />
      )}
    </>
  );
}
