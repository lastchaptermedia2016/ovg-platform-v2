# Phone latency spike (phase 1)

A throwaway test, not part of the app. It answers one question: is a call from
a Twilio South Africa number, through LiveKit Cloud in the EU, with Groq for
the brain and Orpheus for the voice, fast enough to feel like a person?

Nothing under `src/` imports this folder, and it touches no database.

## What it runs

- Speech to text: Deepgram Nova-3 through LiveKit Inference (no Deepgram key needed), told the store's brand and product names ahead of time as key terms, so "Bosch" isn't heard as "posh" (`keyterms.py`)
- Brain: Groq `openai/gpt-oss-120b`, reasoning effort low, with one tool, `lookup_product`, that reads `products.json`. Its answer always says which case it is: in stock, out of stock, or no match with the closest products, so a misheard name is never answered as out of stock (`lookup.py`)
- Voice: Groq Orpheus (`canopylabs/orpheus-v1-english`), or Deepgram Aura-2 through LiveKit Inference when `VOICE=aura2`
- Silero VAD, LiveKit's turn detector and preemptive generation. When the turn detector thinks the caller is mid-sentence, the agent waits at most 1.5 seconds before answering, not LiveKit's 2.5 (`turn_settings.py`)
- Callbacks: the agent can't sell, so when a caller wants to buy it takes their name and number, offers the number they're calling from, reads the number back digit by digit, and only promises a call once the caller confirms and the request is saved (`callbacks.py`). The number has to be made of digits the caller actually said, so the model can't add a digit the speech-to-text missed. The save is refused until the caller says yes to the read-back, so the model can't save in the same breath as reading the number out, and a no drops that number so it isn't read or saved again. Requests go to `callbacks/requests.jsonl` (not in git; it holds names and numbers). Logs only show the last three digits. On LiveKit Cloud that file is lost when the worker stops; phase 3 stores callbacks in the platform instead
- Spoken text: gpt-oss on Groq can send one reply as several short messages with nothing between them ("right?Great"). `spoken_text.py` puts the space back where a sentence end runs into a capital letter, before the text reaches the voice or the call history. It also ends each reply on its first question, across every step of the reply, so the agent never asks twice or answers for the caller ("Is that correct? Yes.")
- `products.json` uses the same product shape as the platform's store lookup (`src/core/catalog/types.ts`), so a live WooCommerce catalog can replace it without changing the key terms or the lookup
- Replies are cut into pieces of 200 characters at most before they reach Orpheus, which rejects longer text. Pieces never split a number or a price (`splitter.py`).

## Setup (Windows, Command Prompt)

Needs Python 3.10 to 3.13.

```
cd C:\ovg-platform-v2\spikes\phone-latency
py -3.12 -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
copy .env.example .env
```

Fill in `.env`. Names only here; the values come from your accounts:

| Name | Where it comes from |
|---|---|
| `LIVEKIT_URL` | LiveKit Cloud project, Settings, the `wss://` project URL |
| `LIVEKIT_API_KEY` | LiveKit Cloud project, Settings, API keys |
| `LIVEKIT_API_SECRET` | Same key, shown once when you create it |
| `GROQ_API_KEY` | console.groq.com, API Keys (use a new key just for the phone product) |
| `VOICE` | `orpheus` (default) or `aura2` |
| `ORPHEUS_VOICE` | Optional, default `autumn` |
| `AURA_VOICE` | Optional, default `athena` |
| `TURN_MIN_DELAY` | Optional, default `0.3` seconds: the wait when the caller sounds finished |
| `TURN_MAX_DELAY` | Optional, default `1.5` seconds: the longest wait when the caller sounds mid-sentence. Raise it if callers get cut off |

Then download the turn detector and VAD model files once:

```
python agent.py download-files
```

## Run it

Quick check with your laptop's microphone (no phone line, so it measures
everything except the Twilio leg):

```
python agent.py console
```

### Real test over the phone

Run the worker in LiveKit Cloud's EU region, not on your laptop. On the laptop
the audio would go SA to the EU and back to SA before it reaches Groq in the
EU, so the numbers wouldn't match the real setup.

The LiveKit inbound trunk's dispatch rule must send calls to the agent named
`latency-spike`. Then, with the LiveKit CLI installed and signed in
(`lk cloud auth`):

```
copy .env.example secrets.env
```

Keep only `GROQ_API_KEY` and `VOICE` in `secrets.env`, then:

```
lk agent create --region eu-central --secrets-file secrets.env
```

The CLI writes a Dockerfile if there isn't one. To switch to Aura-2, change
`VOICE` to `aura2` and update the agent's secrets (`lk agent --help` lists the
command for this in your CLI version). If the deploy log says a `LIVEKIT_`
value is missing, add those three to `secrets.env` too.

To redeploy after a code change, from this folder (it reads `livekit.toml`):

```
lk agent deploy
```

To change only secrets, `lk agent update-secrets --secrets-file secrets.env`
updates them and restarts the agent.

### Getting the numbers back from LiveKit Cloud

`lk agent logs` won't have them. On LiveKit Cloud each call's job writes its
log to its own file, which Cloud collects into that session's Agent insights.
`lk agent logs` only streams the worker server's own lines (registering,
receiving jobs), so it never shows a `LATENCY` line. Agent observability has to
be on in the project's settings, and the logs are kept for 30 days.

Get them per call, with the CLI signed in as a project admin (CLI 3.0 or later):

```
lk analytics session list --since 24h --room call-
lk analytics session logs RM_xxxxxxxx --json --limit 1000 > logs\cloud-1.json
python latency_log.py logs\cloud-1.json logs\cloud-2.json
```

`session list` gives each call's session ID (`RM_...`). Save one file per call.
The dashboard's Download data on a session gives a zip whose `logs.json` the
parser also reads. Pass only the cloud files, so laptop runs don't mix in.
The first lines of the output say how many records each file held: check them
against the calls you made.

The saved files hold the room name, which includes the caller's number. Keep
them out of git (`logs/` is ignored) and don't paste whole lines anywhere.

## Tests

```
python -m pytest
```

## Reading the log

Each call appends to `logs/<date>-<voice>.jsonl` on a laptop run, and writes the same records as `LATENCY` lines in its log. It holds timings and counts
only: no words from the call and no phone numbers.

- `turn` lines: `end_of_turn_delay`, `transcription_delay`, `llm_ttft` (first
  token), `tts_ttfb` (first audio byte) and `voice_to_voice` (LiveKit's
  end-of-your-speech to first-agent-audio time), all in seconds.
- `call` lines: call length in seconds, LLM input, cached and output tokens,
  and TTS characters.

Print the results table:

```
python latency_log.py
```

With no paths it reads every `logs/*.jsonl`. It prints the gate table, then a
step table with the median and slowest time of each step (end of turn,
transcription, LLM first token, TTS first audio, voice to voice), so you can
see which step makes a turn slow. A record found in two files counts once.

Exit gate: median voice to voice under 1.5 s and p90 under 2.2 s. If Orpheus
fails and Aura-2 passes, Aura-2 becomes the default voice.

## Checklist: 20 test calls

1. Twilio number, Elastic SIP trunk and LiveKit inbound trunk set up, with a dispatch rule to `latency-spike`.
2. `python -m pytest` passes and `python agent.py console` answers you on the laptop.
3. Deploy to `eu-central` with `VOICE=orpheus`. Phone the number from a cellphone on a normal network, not Wi-Fi calling.
4. Make 10 calls of about a minute each. In each, ask about all three products, ask one off-topic question, and interrupt the agent once.
5. Mix it up: ask for a price, ask what's out of stock, ask for a product the store doesn't have.
6. Switch `VOICE` to `aura2`, wait for the agent to restart, and make the same 10 calls.
7. Save each call's logs with `lk analytics session logs` (see "Getting the numbers back from LiveKit Cloud"), run `python latency_log.py` on those files only and copy both tables.
8. Fill in the results table below from it.
9. Note anything that felt wrong even when the numbers passed: talking over you, cut-off words, odd prices.
10. Send me the table and notes. Don't send the log files or recordings.

## Results

| Voice | Median v2v | p90 v2v | Gate | LLM input/min | cached/min | output/min | TTS chars/min |
|---|---|---|---|---|---|---|---|
| Orpheus | | | | | | | |
| Aura-2 | | | | | | | |
