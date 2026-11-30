# Bootstrapping a deployment

The accounts and settings spotimy needs before its first deploy. They are made once, by hand, in this order. The repo refers to each by the name given here, and holds no values. To run the checks on a laptop, see [setup.md](setup.md).

## 1. AWS

1. Make an AWS account that holds spotimy and nothing else. Work in `us-east-1`: CloudWatch's billing metric exists only there.
2. Under Billing preferences, switch on billing alerts, or the spend alarm never fires.
3. In Parameter Store, Standard tier, in `us-east-1`, make three parameters:
   - `/spotimy/alerts/email`, a String: the address alerts go to.
   - `/spotimy/alerts/monthly-spend`, a String: the monthly bill in US dollars that sets off the spend alarm, such as `5`.
   - `/spotimy/session-key`, a SecureString: the key that signs sessions. Make it with `openssl rand -base64 48`.

## 2. Spotify

1. Sign in at https://developer.spotify.com/dashboard with the account that will own the app. It needs Spotify Premium: an app in development mode stops working when its owner's Premium lapses.
2. Create an app called spotimy. Tick Web API. Spotify asks for a redirect URI now, so give it `http://127.0.0.1:8888/callback` for the moment. Step 5 replaces it.
3. Under User Management, add each person who will use spotimy, by the name and email address of their Spotify account. Five at most, the owner included.
4. Copy the app's Client ID. It is not a secret.

## 3. GitHub

1. Make the repo `t-d-d/spotimy` and push this code to main. Its first deploy run fails, since nothing below exists yet.
2. Read its numeric ids: `gh api repos/t-d-d/spotimy --jq '.owner.id, .id'`.
3. Apply [infra/github-oidc.cfn.yml](../infra/github-oidc.cfn.yml) once by hand, as the stack `spotimy` in `us-east-1`, with the capability `CAPABILITY_NAMED_IAM`, and the parameters `GitHubOwnerId` and `GitHubRepoId` set to those ids. It makes GitHub's OIDC provider and the role `spotimy-github-deploy`, which only a job on main can assume. Each deploy applies it again after that.

   ```
   aws cloudformation deploy --region us-east-1 --stack-name spotimy \
     --template-file infra/github-oidc.cfn.yml --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides GitHubOwnerId=<owner id> GitHubRepoId=<repo id>
   ```

4. Set the repo variables `AWS_DEPLOY_ROLE_ARN` (the stack's output), `AWS_REGION` (`us-east-1`) and `SPOTIFY_CLIENT_ID`, and the repo secret `SERVERLESS_ACCESS_KEY`, from the Serverless Framework dashboard.
5. Give main a ruleset that requires a pull request and the `gate` check.

## 4. The first deploy

Start the deploy by hand on main, from the Actions tab or with `gh workflow run deploy.yml --ref main`. The run's summary gives the page's address and the redirect URI to use.

## 5. Finishing

1. In the Spotify app's settings, replace the redirect URI with the one the deploy gave: the page's address followed by `/api/callback`.
2. Confirm the alert email. The first deploy makes the alert topic, and AWS emails a link from `no-reply@sns.amazonaws.com`. No alarm reaches anyone until it is clicked, and it lasts three days.
3. Open the page and sign in. Then each other person signs in. Nothing changes in anyone's library until they press Apply plan.

To check that an alarm reaches you, run this in CloudShell in `us-east-1`:

```
aws cloudwatch set-alarm-state --alarm-name spotimy-error-lines \
  --state-value ALARM --state-reason "Checking the alert email arrives"
```

## 6. Governor's alarm hook (optional)

Each alarm can also fire governor's `operator` hook, which starts a session that reads the logs and files what it finds. Without it the alarms still email you, and the deploy's `alarm-hook` job applies nothing and passes.

After the pull request that lists the hook in `.github/governor.json` has merged, mint its key once, from a checkout of `t-d-d/gh-governor`:

```
node scripts/hook-key.mjs --repo t-d-d/spotimy --hook operator \
  --parameter-store /spotimy/governor \
  --profile <governor's AWS profile> \
  --target-profile <spotimy's AWS profile> --target-region us-east-1 \
  --target-account <spotimy's account id>
```

It writes two parameters in spotimy's account: `/spotimy/governor/hook-key`, a SecureString holding the key, and `/spotimy/governor/hook-url`, a String holding the hook's URL. Neither value appears on screen, and neither is a GitHub secret. The next deploy applies the hook's stack. The key is worked out from the hook's `keyVersion`, so running the command again at the same version writes the same key. To rotate it, raise `keyVersion` in `.github/governor.json` in a pull request, and once that has merged run the command again. The function picks the new key up at the next alarm, with no deploy. The whole procedure is in `docs/hooks.md` in `t-d-d/gh-governor`.

Once the hook is in place, the `set-alarm-state` check in step 5 also starts an operator session, which reads the logs and files a `type: qa` issue saying nothing needs doing.
