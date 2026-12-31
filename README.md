# 0vai

0vai is a free AI assistant for everyday questions, writing, coding, research, and planning. It runs in the browser with no account and no payment details required, and it offers a free OpenAI-compatible API for developers who want the same models inside their own apps.

Live site: https://0vai.vercel.app

## Void V1 Flash

Void V1 Flash is the model behind the 0vai API. It is a 31 billion total parameter hybrid Mixture-of-Experts reasoning model with about 3 billion activated parameters per token and a 262,144 token context window. It supports text, image, audio, and video input with native reasoning enabled by default, and is optimized for fast agentic workflows, document intelligence, computer use, and complex multimodal reasoning tasks. A compact efficient model built for speed: strong reasoning depth without the latency of larger frontier models.

Through the API you get:

- An OpenAI-compatible `POST /v1/chat/completions` endpoint at `https://0vai.vercel.app/api/v1`.
- Streamed responses with visible reasoning for clients that display it.
- Reasoning controls through `reasoning_effort` (`none`, `low`, `high`) and function calling through standard `tools` and `tool_choice` fields.
- Free API keys from the site API keys page. Add yours as `Authorization: Bearer void_sk_...` and set `"model": "void-v1-flash"`.

## Features

### Free access and developer API

- Free to use in the browser, right from the homepage.
- Free API keys can be generated on the site API keys page and used with any OpenAI-compatible client.
- API base URL: `https://0vai.vercel.app/api/v1`
- Streaming responses over server-sent events, including streamed reasoning.

### Models for different kinds of work

| Model | Best for |
| --- | --- |
| 0 | Balanced everyday chat and questions |
| 00 | The fastest answers, shortest correct response first |
| 000 | Fast, structured, high-quality answers |
| V | Direct, blunt answers with no filler |
| VV | Coding and building complete files |
| VVV | Deep, careful reasoning for hard problems |

A Humanizer mode is also available. It rewrites text so it sounds naturally human while preserving meaning, facts, and formatting.

### Reasoning you can follow

- Thinking is shown live in a collapsible block while a response is generated.
- Reasoning effort can be adjusted from low to maximum, so simple questions stay fast and hard problems get more room.
- API clients receive reasoning as standard `reasoning_content` fields in both streamed and non-streamed responses.

### Current answers with web search

- Turn on web search for live, time-sensitive questions, or let automatic search decide when current information is needed.
- Answers based on search results cite their sources, and a Sources list is kept under each searched answer.

### Coding and building

- Code mode produces complete, working code rather than fragments.
- The VV builder model returns whole files in a structured format that can be saved and run directly, instead of code pasted into chat prose.

### Vision, images, and files

- Attach images to a chat message and ask questions about them.
- Generate images in image mode on supported models.
- Attach text files and ZIP archives to a conversation, and conversations are saved in the browser for later.

## API quick start

Generate a free API key on the site API keys page, then call the chat completions endpoint:

```bash
curl https://0vai.vercel.app/api/v1/chat/completions \
  -H "Authorization: Bearer void_sk_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "void-v1-flash",
    "messages": [
      {"role": "user", "content": "Write a haiku about autumn leaves."}
    ],
    "stream": false
  }'
```

Useful options:

- `stream: true` for server-sent events, including streamed reasoning deltas.
- `reasoning_effort`: `none`, `low`, or `high`. Omit it for `low`; `none` turns reasoning off.
- `tools` and `tool_choice` are supported for function calling and agentic workflows.
- `max_tokens` controls the maximum response length.

### Rate limits

The API is free and rate limited per IP address. Using a different API key does not reset the limit. If you are rate limited, wait one hour and the limit resets automatically.

## Responsible use

Messages and data sent through this platform are used for model training by default. Do not share passwords, credentials, or sensitive personal information. AI responses can be wrong, so verify important facts before relying on them.

## Technology

The frontend is a single self-contained page (`index.html`) with no build step, served by Vercel. The `api/` directory contains the Edge Functions behind chat, search, image generation, issues, and the public Void V1 Flash API served under `/api/v1`.
