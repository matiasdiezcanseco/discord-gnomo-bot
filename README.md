# Gnomo

Personal Discord assistant for one configured guild. Mention the bot to converse,
request phrases/photos, channel history, members/presence/voice, public search and
web reading, image understanding, image creation, explicit channel memories, a channel
media library (save, search and share images) and own reminders. Birthdays use the
approved collection and the same reliable notice dispatcher.

Ask Gnomo to react to a comment by mentioning it in a reply, for example
`@Gnomo reacciona con algo apropiado`. It scans the server's available custom emojis
(including role restrictions) with `server_emojis` before choosing an emoji by name;
Unicode is the fallback. `message_react` targets the replied-to message, the current
request, or a message selected from the current channel's history. Reactions stay
within the originating channel/thread and require an explicit request.

Ask Gnomo for a poll, for example `@Gnomo haz una encuesta: ¿dónde comemos el viernes? pizza,
sushi o pollada, 24 horas`. `poll_create` posts a native Discord poll in the current channel,
replying to the request: 2-10 answers, 1-768 hours (24 by default), optional multi-choice and
emoji per answer. Discord stores the votes, closes the poll and posts the result, so Gnomo keeps
no poll state. Each user can create one poll per `POLL_COOLDOWN_SECONDS` (default 600, 10
minutes; Redis key `gnomo:poll-quota:v1:<guild>:<user>`, `SET NX EX`); a refused or failed
post gives the slot back, and without Redis no poll is created. `poll_results` reads the current votes of a poll in
the same channel (the replied-to message, or one from history); counts are approximate until
Discord finalizes them. The bot needs the SendPolls permission.

Unprompted reactions keep the chat lively in channels listed in
`AMBIENT_REACTION_CHANNEL_IDS` (comma-separated; empty or unset turns them off). Every 8-16
human messages per channel, Gnomo reacts to the current message with the emoji that fits best.
It uses a matching server custom emoji first and falls back to a standard one. It skips
messages where nothing fits, such as bad news. The countdown is one Redis key per channel
(`gnomo:ambient-reaction:v1:<guild>:<channel>`), drawn at random and re-armed by one Lua
script. Messages that mention Gnomo get a reply and do not count. The same deployment policy
and live channel access as a tagged request apply. Only the reacted-to message's text goes to
the model ([ADR 0008](docs/adr/0008-unprompted-reactions.md)).

Image creation (`image_generate`, OpenAI `OPENAI_IMAGE_MODEL`, default `gpt-image-1-mini`)
is limited to one image per user per hour. The limit lives in Redis
(`gnomo:image-quota:v1:<guild>:<user>`, `SET NX EX 3600`) and is taken before any credit
is spent. If Redis cannot be reached, no image is created. A content-policy refusal gives
the slot back; a timeout or provider error keeps it, because the credit may already be spent.

Voice messages (`speech_generate`) speak in the Gnomo's voice. With `FISH_AUDIO_API_KEY` and
`FISH_AUDIO_VOICE_ID` set, they use Fish Audio's pay-as-you-go `/v1/tts` with that custom voice
(`FISH_AUDIO_MODEL`, default `s2.1-pro`; the optional style goes in as a leading `[cue]`, and 24 kHz
PCM goes through the same encoder and 30 s cut, cancelling the download past it). Otherwise they
use OpenAI Realtime `OPENAI_SPEECH_MODEL`, default `gpt-realtime-2.1-mini`, voice
`OPENAI_SPEECH_VOICE`, default `cedar`. Each user gets one audio per `SPEECH_COOLDOWN_MINUTES`
(or the older `OPENAI_SPEECH_COOLDOWN_MINUTES`; default 10), using the same Redis rule
(`gnomo:speech-quota:v1:<guild>:<user>`). Text is capped at 350 characters (~25 s) and the audio
is cut at 30 s, closing the socket so the overrun spends nothing more. The `/v1/audio/speech` models (`gpt-4o-mini-tts`,
`tts-1`) shut down on 2027-01-06, so one Realtime WebSocket session per audio returns 24 kHz PCM,
which Gnomo encodes into Ogg/Opus (WebAssembly `opusscript`, no ffmpeg) with its real duration and
loudness waveform. It is posted as a native Discord voice message (`IS_VOICE_MESSAGE`, alone,
without text) through REST, because discord.js does not forward `duration_secs`/`waveform`.
Without the SendVoiceMessages permission the same `.ogg` is sent as a regular playable file.

To debug locally without Discord, run `npm run sandbox`: the full production runtime
(real model, tools, memory, reminders, schedulers) with the terminal as transport and
only local PostgreSQL/Redis. See [sandbox usage](docs/sandbox.md).

To diagnose production behavior from the logs, see [debugging](docs/debugging.md).

Install Node 24 and run `npm ci --ignore-scripts`. Copy `.env-example` to `.env`.
`npm start` defaults to **paused**, without logging into Discord. Configure the
required variables before selecting `RUNTIME_MODE=pilot` (explicit comma-separated
`RUNTIME_CHANNEL_IDS`) or `guild` (all effectively authorized channels in GUILD_ID).
`OPENAI_MODEL` is honored; the example retains gpt-5-mini and the established code
fallback remains gpt-4o-mini. No silent model replacement is performed.

For local PostgreSQL/pgvector, the existing Redis and an optional containerized bot,
follow [local testing and Supabase deployment](docs/local-testing.md). The same
Docker image accepts Neon or Supabase connection URLs at deployment time.

Active mode requires BOT_TOKEN, GUILD_ID, OPENAI_API_KEY and REDIS_URL. Redis stores
deduplication and durable notices, not a permanent conversation archive. Context
comes from the current channel/thread, bounded and reauthorized. Ambient messages,
bots, other guilds and DMs do not invoke Gnomo (ambient messages only drive the
unprompted-reaction countdown described above).

Optional capabilities require BUCKET_URL (phrases/photos/birthday JSON),
BROWSERBASE_API_KEY (search/news), BUCKET_NAME/AWS_* (public S3/Tigris bucket for the
channel [media library](docs/media-library.md), plus database and owner), or DATABASE_URL/DATABASE_URL_POOLED plus trusted
MEMORY_OWNER_ID (17–20 digit Discord ID) for explicit memories. Optional
PILOT_MEMORY_EMBEDDING_MODEL enables embeddings; omission uses lexical retrieval.
Neon runtime uses the pooled URL; migrations use the direct URL. The older
PILOT_MEMORY_DATABASE_URL remains a fallback alias. See [Neon deployment](docs/neon.md).
GNOMOS_CHANNEL_ID is required for birthdays and the approved memory migration
destination. Time expressions and birthdays use America/Lima. Omit unused optional
variables. Missing capability configuration produces unavailable results.

Enable Guilds, GuildMessages, MessageContent, GuildMembers, GuildPresences and
GuildVoiceStates intents; enable privileged intents in the Discord developer portal.
Grant ViewChannel, ReadMessageHistory, SendMessages/SendMessagesInThreads as needed, plus
SendVoiceMessages for native voice messages, SendPolls for polls and AddReactions for new emoji
reactions
([Discord reaction API](https://github.com/discord/discord-api-docs/blob/main/developers/resources/message.mdx#create-reaction)).
Private threads also require membership. Execution and delivery recheck effective
permissions. No administrative permissions are needed. Role/everyone/here mentions
are disabled; only explicitly authorized individual recipients may be notified.

`npm run verify` runs behavior tests, types, build and lint. Persistence cases report
skips without explicit isolated test URLs. For a complete run with your own Docker
resources, use [the transition runbook](docs/runtime-transition.md). Persistence uses
Drizzle ORM over node-postgres with versioned migrations. When a database is
configured, server startup automatically applies pending migrations before
Discord login, scheduled jobs or HTTP listening; failure aborts startup. Applied
migrations are skipped. The console sandbox runs the same startup migrations.
See [Drizzle operations](docs/drizzle.md).

`GET /health` checks Discord readiness, configured Redis and optional bucket.
Paused Discord is not ready. `GET /health/diagnostics` reports rollout mode, model
and configuration presence without secrets, content or network probes. Protect the
HTTP service within the deployment network. Trace events identify invocation,
status, steps, external calls and elapsed time without bodies or raw errors.

Architecture, transition/rollback, coverage and external acceptance gates:
[docs/runtime-transition.md](docs/runtime-transition.md). Live runner and unchanged
sampling limits: [docs/compound-conversations.md](docs/compound-conversations.md).
Startup migrates the configured database schema, including in paused mode; it
never imports legacy data or changes rollout mode. Builds do not run migrations.

Build the production image with `docker build -t gnomo .`; it starts with
`node dist/main.js`. For a local paused smoke,
use `docker run --rm -p 127.0.0.1:3000:3000 gnomo`. Diagnostics should report paused;
`/health` returns 503 while Discord is deliberately disconnected. SQL/operator
artifacts and the compiled Drizzle migrator remain packaged. Startup and the
manual `db:migrate` command share the same journal and serialization lock. Run TypeScript
operator scripts from an operator installation with development dependencies.
Real Docker validation evidence is in [the final review report](docs/final-code-review.md).
