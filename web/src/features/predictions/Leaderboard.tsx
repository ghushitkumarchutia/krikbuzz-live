import type { Ranking } from "../../../../shared/contract.ts";
export function Leaderboard({
  rows,
  userId,
}: {
  rows: Ranking[];
  userId?: string;
}) {
  return (
    <section
      aria-label='Rankings'
      className='rounded-2xl border border-ink/10 bg-white p-5'
    >
      <h2 className='text-lg font-bold tracking-tight'>Rankings</h2>
      {!rows.length ? (
        <p className='mt-2 text-sm text-ink/70'>
          No scores yet. Make a pick to join the next over.
        </p>
      ) : (
        <div className='mt-3 max-h-72 overflow-auto'>
          <table className='w-full text-left text-sm'>
            <thead className='text-xs text-ink/75'>
              <tr>
                <th>Rank</th>
                <th>Fan</th>
                <th className='text-right'>Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.userId}
                  className={
                    "border-b border-ink/10 " +
                    (row.userId === userId ? "bg-lime/30 font-bold" : "")
                  }
                >
                  <td className='py-3 pl-2'>{row.rank}</td>
                  <td className='max-w-36 break-words'>
                    {row.name}
                    {row.userId === userId ? " (you)" : ""}
                  </td>
                  <td className='pr-1 text-right font-bold'>{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
