import { card, PageHeading } from "./ui";

const STEPS: { title: string; text: string }[] = [
  {
    title: "1. Add your team",
    text: "On the Team page, add each person with their roles, the most hours they can work in a week, and when they're available.",
  },
  {
    title: "2. Add the week's shifts",
    text: "On the Schedule page, add shifts by hand, start from a template or last week, or upload a photo or PDF of a schedule you already have.",
  },
  {
    title: "3. Create the schedule",
    text: "ShiftSense picks who works each seat, following your Rules and everyone's hours and availability. Check it, then publish.",
  },
  {
    title: "4. Handle call-outs",
    text: "Click a name on the published week to call them out. ShiftSense shows the ways to cover it with the fewest changes, and you choose one.",
  },
  {
    title: "5. Check the risk",
    text: "Check call-out risk shows, for every person on the week, what would happen if they called out: covered, short, or no fix.",
  },
];

const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Why is a seat empty?",
    a: "Nobody could work it without breaking a rule: they're not available, already working, short on rest, or over their weekly hours. Give someone the hours, availability or role on the Team page, then use Fill.",
  },
  {
    q: "Does ShiftSense change a published week by itself?",
    a: "Never. Every change, including call-out cover, is shown to you first and only goes live when you publish it.",
  },
  {
    q: "What does the AI do with an uploaded schedule?",
    a: "It only reads the file into rows you can check and edit. Placing people is done by ShiftSense's own rules, and anyone who doesn't fit is listed with the reason.",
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
