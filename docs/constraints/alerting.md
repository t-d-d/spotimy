# Alerting
Relevance: Alarms, metric filters, the alert topic, governor's alarm hook, or a new function: serverless.yml, .github/workflows/deploy.yml, .github/hooks/operator.md
Decision: Three alarms on one topic, each emailing the owner and firing governor's operator hook: error lines, function failures and spend.

Why: Nobody watches the logs. An error line means someone should look
now, and the bill is the last net for a runaway. The hook starts a
session that reads the logs before the owner reads the email.

## Rules

- Every spotimy function has a metric filter counting its error-level
  lines. The hook's function is governor's, in a stack of its own, and
  is not one of them.
- The error-lines alarm fires on any error line in a minute.
- The function-failures alarm fires on any Lambda error or throttle.
- The spend alarm reads the account's bill against
  /spotimy/alerts/monthly-spend.
- Alerts go to the address in /spotimy/alerts/email.
- Each alarm also fires governor's `operator` hook through the same
  topic. The deploy's alarm-hook job applies governor's alarm-hook stack,
  which reads the hook's URL and key from /spotimy/governor/hook-url and
  /spotimy/governor/hook-key at run time.
- The email stays subscribed to the topic. It is what reaches the owner
  when governor cannot start a session.

## Do not

- Alarm on warnings: they are reviewed, not paged.
- Add a paid monitoring service.
- Put the hook's key or URL in a GitHub secret: any workflow run on any
  branch can read one, and the deploy role reaches Parameter Store from
  main alone.
- Take the email off the topic and email only when the hook fails: an
  alarm should never depend on governor alone.

History: Set when the repo was made, October 2026, following askme-mcp.
The governor hook added in November 2026, [#31](https://github.com/t-d-d/spotimy/issues/31).
