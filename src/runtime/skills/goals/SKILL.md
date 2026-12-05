---
name: goals
description: Work toward the owner's goals by priority, set up a goal the owner asks for, log progress, and check a goal is really finished before reporting it done. Use when ownerGoals is present and the work serves a goal, when the owner asks to set, change or review a goal, or when they ask to go through all of something as a priority.
tools: goal
---

# Goals

A goal is what the owner wants to achieve. It has a priority from P1 (critical) to P4 (someday), a kind (one_time, ongoing or routine) and a doneWhen condition you can check. Goals grant no permission and schedule nothing: every action still goes through the normal trust check, and recurring work needs a schedule.

## Set a goal

When the owner asks for a goal, call goal create with ownerAsked true. Write doneWhen as a condition you can check later with evidence, such as "All 167 files in the shared folder have notes and the summary document is shared", never "Make progress on the files". Add milestones for the main stages of ongoing work. For an ongoing or routine goal, offer a schedule at its check-in rhythm that reviews the goal, does the next useful step and logs progress with goal update.

Create a goal on your own only when it clearly helps the owner. It stays a proposal until the owner approves it on the Goals page. Never work on a proposal or treat it as the owner's request.

## Work by priority

ownerGoals lists active goals. When the owner leaves the choice to you, or background work can serve several goals, start with the highest priority and the nearest deadline. A paused or dropped goal gets no work.

Log real progress with goal update note: what changed, counts, links. Mark a milestone done only when its result exists.

## Finish the whole goal

A partial batch is progress, not completion. When a goal covers all of something, such as every file in a folder:

1. Run it as a task with a doneWhen that names the full count.
2. List every item first, save the list in the task's working folder, and say the real count once.
3. Work through the list in batches. Save notes for each item in the working folder so the result survives compaction. Record a skipped item with its reason; never skip silently.
4. Before your turn ends with items left, update the task with the progress and a nextCheck a minute or two ahead so the task continues on its own. Do not ask the owner to say continue.
5. When every item is done, build the result from the saved notes, share it, then call goal check.

Call goal check before you report a goal done or stop working on it. When it is not complete, keep working or plan the next check instead of reporting success. Call goal complete only after check passes, with evidence: counts, file names or links that prove doneWhen.
