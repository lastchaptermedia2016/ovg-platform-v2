# Phone latency spike (phase 1)

A throwaway test, not part of the app. It answers one question: is a call from
a Twilio South Africa number, through LiveKit Cloud in the EU, with Groq for
the brain and Orpheus for the voice, fast enough to feel like a person?

Nothing under `src/` imports this folder, and it touches no database.

## What it runs

- Speech to text: Deepgram Nova-3 through LiveKit Inference (no Deepgram key needed)
- Brain: Groq `openai/gpt-oss-120b`, reasoning effort low, with one tool, `lookup_product`, that reads `products.json`
- Voice: Groq Orpheus (`canopylabs/orpheus-v1-english`), or Deepgram Aura-2 through LiveKit Inference when `VOICE=aura2`
- Silero VAD, LiveKit's turn detector and preemptive generation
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

Get the numbers back with `lk agent logs > logs\cloud.jsonl`. The parser
picks out the `LATENCY` lines and skips the rest.

## Tests

```
python -m pytest
```

## Reading the log

Each call appends to `logs/<date>-<voice>.jsonl` on a laptop run, and writes the same records as `LATENCY` lines in the worker log. It holds timings and counts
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

Exit gate: median voice to voice under 1.5 s and p90 under 2.2 s. If Orpheus
fails and Aura-2 passes, Aura-2 becomes the default voice.

## Checklist: 20 test calls

1. Twilio number, Elastic SIP trunk and LiveKit inbound trunk set up, with a dispatch rule to `latency-spike`.
2. `python -m pytest` passes and `python agent.py console` answers you on the laptop.
3. Deploy to `eu-central` with `VOICE=orpheus`. Phone the number from a cellphone on a normal network, not Wi-Fi calling.
4. Make 10 calls of about a minute each. In each, ask about all three products, ask one off-topic question, and interrupt the agent once.
5. Mix it up: ask for a price, ask what's out of stock, ask for a product the store doesn't have.
6. Switch `VOICE` to `aura2`, wait for the agent to restart, and make the same 10 calls.
7. Save `lk agent logs` to `logs\cloud.jsonl`, run `python latency_log.py` and copy the table.
8. Fill in the results table below from it.
9. Note anything that felt wrong even when the numbers passed: talking over you, cut-off words, odd prices.
10. Send me the table and notes. Don't send the log files or recordings.

## Results

| Voice | Median v2v | p90 v2v | Gate | LLM input/min | cached/min | output/min | TTS chars/min |
|---|---|---|---|---|---|---|---|
| Orpheus | | | | | | | |
| Aura-2 | | | | | | | |
