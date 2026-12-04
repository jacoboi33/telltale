// The tour's sequencing. Everything the page does is handed in as `deps`, so the order of events,
// the skipping and the races (a second press, a switch made by hand, a load that finishes late)
// are tested without a DOM. js/tourview.js supplies the real deps.
//
// Two request counters (js/latest.js) keep to "one card or none": every start takes a number, and so
// does every move to a step. A result that is not the newest is dropped, and ending a tour takes a
// number too, so whatever was still loading cannot show a card afterwards.
//
// deps:
//   loadPlan()               -> Promise<{ caught, untested }>, each a loaded session or null
//   ensureSample(file, fresh)-> Promise<boolean>, shows the sample; false when it cannot be shown
//   selectStep(stepNumber)   -> boolean, selects a step the way a click does
//   loadFinal()              -> Promise, the page as a visitor finds it (after Finish)
//   show(view|null)          paints the card and the outline, or hides them
//   announce(text)           the polite live region
//   focusButton()            focus on "Take the tour"
//   remember(answer)         'finished' or 'dismissed'
//   clearAddress()           takes ?tour=1 out of the address
import { createLatest } from './latest.js';
import {
  buildTour, startTour, restartTour, nextStep, backStep, endTour, skipStep,
  currentStep, counter, isLast, canGoBack, idleTour,
} from './tour.js';

export function createTourFlow(deps) {
  const latestStart = createLatest();
  const latestMove = createLatest();
  let machine = idleTour;
  let loading = false; // a start is waiting for its plan

  const cancel = () => {
    latestStart(async () => null, () => {});
    latestMove(async () => null, () => {});
    loading = false;
  };

  async function prepare(step) {
    try {
      if (step.file !== null && !(await deps.ensureSample(step.file, step.fresh))) return false;
      if (step.stepNumber !== null && !deps.selectStep(step.stepNumber)) return false;
      return true;
    } catch {
      return false;
    }
  }

  function paint() {
    const step = currentStep(machine);
    const { n, total } = counter(machine);
    deps.show({
      n, total, title: step.title, text: step.text, commands: step.commands ?? null, notes: step.notes ?? null,
      after: step.after ?? null, aside: step.aside ?? null, outline: step.outline,
      last: isLast(machine), canGoBack: canGoBack(machine),
    });
    const said = step.commands
      ? [step.text, `${step.commands.join(', then ')}.`, step.after, step.aside].filter((part) => part).join(' ')
      : step.text;
    deps.announce(`Step ${n} of ${total}. ${said}`);
  }

  // Shows the current step. A step that cannot be shown is skipped in the direction of travel.
  async function enter(direction) {
    for (;;) {
      const step = currentStep(machine);
      if (step === null) return;
      let ok = false;
      const applied = await latestMove(() => prepare(step), (r) => { ok = r; });
      if (!applied || !machine.active) return;
      if (ok) {
        paint();
        return;
      }
      machine = skipStep(machine, direction);
      if (!machine.active) {
        await conclude();
        return;
      }
    }
  }

  async function conclude() {
    if (machine.outcome === 'finished') await finishTour();
    else deps.show(null);
  }

  async function finishTour() {
    cancel();
    deps.show(null);
    deps.remember('finished');
    deps.clearAddress();
    deps.focusButton();
    await deps.loadFinal();
  }

  return {
    isActive: () => machine.active,

    /** "Take the tour": from the first step, also while a tour runs. */
    async start() {
      loading = true;
      await latestStart(
        async () => {
          try {
            return await deps.loadPlan();
          } catch {
            return {};
          }
        },
        (plan) => {
          loading = false;
          machine = startTour(buildTour(plan));
        },
      ).then((applied) => (applied ? enter('forward') : undefined));
    },

    async restart() {
      if (!machine.active) return;
      machine = restartTour(machine);
      await enter('forward');
    },

    async next() {
      if (!machine.active) return;
      machine = nextStep(machine);
      if (!machine.active) {
        await finishTour();
        return;
      }
      await enter('forward');
    },

    async back() {
      if (!machine.active || !canGoBack(machine)) return;
      machine = backStep(machine);
      await enter('back');
    },

    /** End tour and Escape: `focus` returns focus to "Take the tour". */
    end({ focus = false } = {}) {
      const was = machine.active || loading;
      const ran = machine.active;
      cancel();
      machine = endTour(machine);
      if (!was) return;
      deps.show(null);
      if (ran) deps.remember('dismissed');
      deps.clearAddress();
      if (focus) deps.focusButton();
    },

    /** The visitor chose another sample or session, or opened an export: the tour ends, focus stays. */
    endQuietly() {
      this.end({ focus: false });
    },
  };
}
