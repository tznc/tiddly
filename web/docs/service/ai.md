---
description: Use hosted Tiddly AI on the Sync or Pro plan, check model prices and your monthly spend limit, or add your own API key.
---

# Choose an AI provider

AI Agents needs the desktop app. On tiddly.app, the agent dock and the **AI** tab say so, the note AI menu is hidden, and task cards wait for the desktop app.

Open **File → Settings...** and choose the **AI** tab. In the agent dock, **Agent settings → AI providers…** opens the same tab. The tab has three parts: your hosted AI spend, the model prices, and your own API keys.

## Hosted Tiddly AI

Hosted AI needs the Sync or Pro plan. On the Free plan, the **AI** tab shows **See plans**, which opens [tiddly.app/pricing](https://tiddly.app/pricing/). Your own API keys work on every plan.

| Plan | Hosted models |
| --- | --- |
| Sync | Haiku 5.5, Sonnet 5.5, Opus 5.5, GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol |
| Pro | Every Sync model, plus Fable 5.2 and GPT-6.3 Astra |

In the agent dock, a model that needs a higher plan shows **· Pro** or **· Sync** after its name.

## Hosted AI billing

Tiddly bills hosted AI per token, at the provider's list price plus 10%. Each call adds up its input, output and cache tokens, then rounds up once to the next millionth of a dollar. Tiddly invoices usage monthly, also on a yearly plan. It invoices early when unbilled usage reaches $10.

Prices in US dollars per million tokens, before tax:

| Model | Input | Output | Cache write | Cache read |
| --- | ---: | ---: | ---: | ---: |
| Haiku 5.5 | 0.11 | 0.55 | 0.1375 | 0.011 |
| Sonnet 5.5 | 2.20 | 11.00 | 2.75 | 0.11 |
| Opus 5.5 | 4.40 | 22.00 | 5.50 | 0.22 |
| Fable 5.2 | 8.80 | 44.00 | 11.00 | 0.22 |
| GPT-6 Luna | 0.11 | 0.55 | none | 0.011 |
| GPT-6.1 Terra | 1.10 | 5.50 | none | 0.055 |
| GPT-6.2 Sol | 2.20 | 11.00 | none | 0.11 |
| GPT-6.3 Astra | 8.80 | 44.00 | none | 0.44 |

The **Model prices** table in the **AI** tab always shows the current prices. Haiku 5.5 accepts up to 100,000 input tokens per request. The GPT models accept up to 272,000. Tiddly refuses a longer prompt before it reaches the provider.

## Monthly spend limit

Your hosted AI spend has a monthly limit. The default is $10 before tax. The **AI** tab shows your spend this month, the limit and the reset date.

When you reach the limit, hosted calls stop until the next billing date. Your own API keys keep working. To change the limit:

1. Choose **Manage billing** in the **AI** tab, or open [tiddly.app/account](https://tiddly.app/account/).
2. Open the **Hosted AI** tab.
3. Enter a new **Monthly limit (USD)** and choose **Save**. Enter 0 to turn hosted AI off. Leave the field empty to return to the $10 default.

## Your own provider

Under **Your API keys**, choose the provider. Enter the key, or the base URL and any required key for a custom endpoint. Choose **Save**, then **Test** to check the model list. Tiddly keeps keys in this device's keychain. **Remove** clears the saved configuration on this device. To invalidate a key, revoke it with the issuer.

## What a chat can read

Claude Code and Codex chats can read and edit the files of your wiki. Hosted and own-key chats cannot. They get the text of the note that you view, and they cannot read or change other notes. They can still use Tiddly's own tools, for example to add a card to the board.

## What leaves the device

A hosted request sends the prompt and its context, including the text of the note you view, through Tiddly's service to the model provider. A provider you configure yourself receives requests under its own terms. Review any note text in a request before you send it. [Encrypted wiki sync](./privacy.md) does not cover content you send for model processing.

## Claude Code and Codex

The desktop app runs these programs with the wiki folder as the working folder. A downloaded wiki can contain settings that run commands, so a run does not use the folder's own settings:

- Claude Code loads your user settings only. It ignores the folder's `.claude/`, `CLAUDE.md` and `.mcp.json`. It also leaves out your own MCP servers.
- Codex treats the folder as untrusted, so it ignores the folder's `.codex/`.

Both can still use Tiddly's own tools. A version of either program that is too old for these options can fail to start.

For plugin authors, see [AI Agents extension points](../reference/plugins/tiddly-ai.md).
