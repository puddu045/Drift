# Deploying semantic Destiny

## Cloudflare and Render

1. In Cloudflare Workers AI, choose **Use REST API** and **Create a Workers AI API Token**. Copy the token and account ID. The hosted model supports 1024-dimensional multilingual embeddings. For each answer, Destiny sends its assigned question and original reply together to Cloudflare's multilingual Gemma 4 interpreter. The model produces a standalone English statement for BGE-M3 and a stance used to filter explicit opposites. The English text exists only in memory. Users see their original replies. [Cloudflare setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) · [Model](https://developers.cloudflare.com/workers-ai/models/bge-m3/) · [Data handling and retention exceptions](https://developers.cloudflare.com/workers-ai/platform/data-usage/)
2. Set the variables below on the Render API service. Keep the existing PostgreSQL and Supabase authentication configuration. Generate the shared cron secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

| Render variable | Value |
|---|---|
| CLOUDFLARE_ACCOUNT_ID | Workers AI account ID |
| CLOUDFLARE_API_TOKEN | Account-scoped Workers AI token |
| DESTINY_EMBEDDING_MODEL | @cf/baai/bge-m3 |
| DESTINY_EMBEDDING_VERSION | 1. Increment when replacing the embedding revision or preprocessing. |
| DESTINY_SEMANTIC_MATCHING_ENABLED | false during deployment, then true after testing |
| CRON_SECRET | The same secret as the admin Vercel project |

3. Deploy the API release using the existing Render build command. It generates Prisma Client and runs `npx prisma migrate deploy`. Review pending migrations first with `npx prisma migrate status`, especially when shipping the earlier profile and question-pool changes in the same release. The answer-context migration adds a nullable stance column. Pending answers with older vectors are automatically reprocessed within the daily budget. The semantic migration adds tables and columns, preserves encounters, and uses UTC midnight to approximate the submission time of legacy answers. Supabase's extension catalog listed pgvector 0.8.2 as available during the read-only check. The migration enables it when permitted. The API can also rank candidates from stored PostgreSQL real arrays.
4. From the API directory with the Render variables set, run `npx tsx scripts/evaluate-destiny.ts` to evaluate the raw embeddings. Run `node --env-file=.env --import tsx scripts/evaluate-destiny-context.ts` to test interpretations in every supported app language and check a same-meaning pair against an opposite. Both commands use Workers AI quota outside the application budget. Set the flag to true to start processing eligible pending answers. In **Admin → Destiny**, set the daily embedding input budget, four thresholds, and three wait boundaries. The last threshold is the floor. Disabling either switch pauses semantic work. Submissions can still wait for the feature to resume.

## Vercel and mobile

Deploy the existing Vercel admin project with root directory `admin`. Set `NEXT_PUBLIC_API_URL` to the Render API origin and add `CRON_SECRET` as a server-only production variable. Redeploy after setting it. The project's `vercel.json` registers `/api/destiny-recovery` daily at 04:13 UTC. Verify the job in the Vercel dashboard. It authenticates to Render and runs a bounded recovery batch. The same database-backed jobs resume on normal Render startup. An idle service may process a threshold later than its nominal time, especially on Vercel Hobby, which schedules within the specified hour. [Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing)

Release the mobile update through the existing Expo workflow to expose previous questions and the new encounter copy. Cloudflare credentials belong only on Render.

## Temporary admin test rounds

Apply the `20261130200000_destiny_test_rounds` migration and deploy the API and admin portal. On Render set `DESTINY_TEST_USER_IDS` to a comma-separated list of Supabase Authentication user UUIDs for dedicated test accounts with completed profiles. The portal reads the list from the API. Super admins and security admins can start rounds under **Destiny → Start a Destiny test round**.

Select one or more testers and an enabled question, then confirm. Testers can submit again immediately. For a repeat match, select both participants. Each reset replaces their current UTC day's answers and removes the selected test encounter from their Destiny history. Earlier answers, moderation evidence, connections and chats are protected. Active testers match only with other configured testers. Matching uses the normal thresholds and embedding budget. Use unconnected accounts to test mutual acceptance.

Remove `DESTINY_TEST_USER_IDS` on Render and redeploy to turn off the endpoint, hide the form and restore the regular matching pool.

## Resource use and calibration

The default budget allows 100 submitted embedding inputs per UTC day, including retries. Each attempt now also makes one text-generation request. Actual usage depends on input and generated tokens, including retries. The free allowance is shared across the Cloudflare account. Admin counts attempted inputs and failures. Cloudflare's dashboard reports billed neurons. Each embedding uses about 4 KiB before database overhead, or about 8 KiB with both real-array and pgvector storage. Comparisons run locally against eligible answers to the same question. [Cloudflare pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

A local CPU evaluation used the quantized Xenova conversion of BGE-M3 with CLS pooling, normalized vectors and UTF-8 synthetic text. Against an English answer about spending time with loved ones, Spanish scored 0.753, Hindi 0.728, Telugu 0.731 and Tamil 0.733. A wealth answer scored 0.587, a family-negation answer 0.536, a sarcastic dinner answer 0.591, and a one-word answer 0.659. For a second question, Spanish, Japanese and French answers about teaching scored 0.854, 0.803 and 0.805 against English. Negated teaching scored 0.579 and solo sailing scored 0.608. An identical answer scored approximately 1. The initial thresholds are 0.90, 0.84, 0.75 and 0.71 at 0, 30, 360 and 1440 minutes. The stricter of both participants' thresholds applies.

These are small-sample starting values. Quantization, serving implementation and batch composition can change scores. An embedding can miss negation or sarcasm and cannot establish compatibility. Review the hosted calibration before enabling production and use the admin controls to adjust.
