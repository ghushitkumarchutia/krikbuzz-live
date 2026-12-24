import type { Card } from "../../../../shared/contract.ts";

export function Summary({ card }: { card: Card }) {
  const { recap } = card;
  return (
    <section className='mt-2 rounded-xl bg-pine p-4 text-sm leading-6 text-white'>
      <h3 className='font-bold text-lime'>
        {card.battingTeam} · AI innings recap
      </h3>
      {recap ? (
        <>
          <p className='mt-1 font-medium'>{recap.summary}</p>
          <ul className='mt-2 list-disc pl-4 text-white/90 marker:text-lime'>
            {recap.highlights.map((h) => (
              <li key={h.id}>{h.text}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          {card.summaryFailed ? "Summary unavailable." : "Summary pending…"}
        </p>
      )}
    </section>
  );
}
