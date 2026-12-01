import { card, PageHeading } from "./ui";

const STEPS: { title: string; text: string }[] = [
  { title: "1. Add your team", text: "Add people with their roles, max hours and weekly hours." },
  {
    title: "2. Add the week's shifts",
    text: "Add shifts by hand, from a template, or upload a photo or PDF.",
  },
  {
    title: "3. Create the schedule",
    text: "ShiftSense fills every spot within your rules. Check it, then publish.",
  },
  {
    title: "4. Handle call-outs",
    text: "Click a name to record a call-out. Pick the cover with the fewest changes.",
  },
  { title: "5. Check the risk", text: "See who you can't afford to lose before the week starts." },
];

const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Why is a spot open?",
    a: "No one could work it within your rules. Add hours or a role on the Team page, then Fill.",
  },
  {
    q: "Does ShiftSense change a published week by itself?",
    a: "Never. Nothing goes live until you publish.",
  },
  {
    q: "What does the AI do with an uploaded schedule?",
    a: "It only reads your file into rows you check. ShiftSense's rules place the people.",
  },
];

/** How ShiftSense works, in a few steps. */
export function HelpPage() {
  return (
    <div className="max-w-3xl space-y-5">
      <PageHeading title="Help" text="How ShiftSense works, in five steps." />
      <ol className={`${card} space-y-4`}>
        {STEPS.map((step) => (
          <li key={step.title}>
            <p className="font-medium text-slate-900">{step.title}</p>
            <p className="mt-0.5 text-sm text-slate-600">{step.text}</p>
          </li>
        ))}
      </ol>
      <section className={`${card} space-y-4`}>
        <h3 className="font-medium text-slate-900">Common questions</h3>
        {QUESTIONS.map((item) => (
          <div key={item.q}>
            <p className="text-sm font-medium text-slate-800">{item.q}</p>
            <p className="mt-0.5 text-sm text-slate-600">{item.a}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
