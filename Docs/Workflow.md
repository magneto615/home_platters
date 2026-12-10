# Workflow: one coordinator, many task sessions

Long single conversations fill up and get compacted, and details get lost. Instead:

## The coordinator ("Platters project advisor")

- **Talks to Chris.** It keeps the to-do list in `Docs/Status.md` and turns requests into tasks.
- **Doesn't build features itself**, apart from tiny fixes (a word, a colour).
- **Starts one cloud session per task.**
  - Repo: `magneto615/home_platters`, same environment.
  - Each task gets its own branch: `task/<short-name>`.
  - The first message is a standalone brief: what to change, why, the files involved, how to test it, and what "done" looks like. A new session knows only `CLAUDE.md` and the brief.
- **Reviews finished work.**
  - Read the diff: `git fetch origin task/x && git diff main...origin/task/x`.
  - Run `tests/smoke.js`.
  - Check the rules in `CLAUDE.md`: no secrets, addresses or personal emails; sw.js bumped; README updated.
  - Then merge to `main`, push (this deploys), apply any SQL or function deploys the task lists, and tell Chris what changed in plain words.
- **Runs independent tasks in parallel.** Tasks that touch the same file go one after another. `admin/index.html` is the usual collision point.
- **Archives task sessions** once they're merged.
- **Records Chris's decisions** in `Docs/Status.md`, so the next coordinator doesn't need this conversation.

## A task session

1. Read `CLAUDE.md` and the brief. Work only on what the brief asks.
2. Work on branch `task/<name>`. Don't push to `main`.
3. Database or function changes can be tried live only if the brief says so. Otherwise, write the SQL into `supabase/*.sql` and say in the report that it still needs applying.
4. Test as `CLAUDE.md` describes, on phone and desktop. `tests/smoke.js` must end with `ERRORS: none`.
5. Push the branch and report back to the coordinator:
   - what changed;
   - what was tested, and what couldn't be;
   - anything that needs applying (SQL, function deploys, secrets Chris must add);
   - any question for Chris.

## When the coordinator gets long

Update `Docs/Status.md`, then start a fresh coordinator whose first message is "Read CLAUDE.md, Docs/Workflow.md and Docs/Status.md, then carry on", and archive the old one.
