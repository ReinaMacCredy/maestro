# Domain modeling

Actively build and sharpen the project's domain model as you design: challenge
terms, invent edge-case scenarios, and define terms and record decisions the
moment they crystallise. Merely reading the existing definitions for vocabulary is a
one-line habit any skill can do; this reference is for when you are changing
the model, not just consuming it.

## Where it lives

A term is defined where it is used: in the SPEC, the doc or the code that
names it. The owner's pick inside one feature goes in the topic's
DECISIONS.md; a domain choice that binds beyond one topic or supersedes an
earlier ruling lives in the maestro store, so it sits in the recall path every
session already reads:

```
maestro decision add "<choice>" --rationale "<why + rejected alternative>" --work <id>   # the recorded decision
maestro search "<word>"                                 # work, notes, decisions, memory
```

## During the session

### Challenge against existing definitions

When the user uses a term that conflicts with an existing definition, call it
out immediately. "The SPEC defines 'cancellation' as X, but you seem to
mean Y. Which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical
term. "You are saying 'account'. Do you mean the Customer or the User? Those
are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific
scenarios. Invent scenarios that probe edge cases and force the user to be
precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If
you find a contradiction, surface it: "The code cancels entire Orders, but you
just said partial cancellation is possible. Which is right?"

### Record terms inline

When a term is resolved, state its definition right there. Do not batch these
up; capture them as they happen. A definition is domain language only: no
implementation details, no file paths, no decisions. When you redefine a term,
say why in the conversation.

### Lock decisions sparingly

Apply [Decisions and readiness](~/maestro/WORKFLOW.md#decisions-and-readiness)
to distinguish a durable domain choice from a reversible implementation detail.
Do not create a decision record for every answer or fact found during modeling.

The rationale carries the rejected alternative and the why; a later reversal
is a new decision with `--supersedes <id>`, never an edit.
