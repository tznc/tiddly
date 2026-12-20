---
description: Check hosted Tiddly AI usage and choose between hosted models and a separately configured API provider.
---

# Choose an AI provider

In a desktop build with Agents enabled, expand the agent dock and open **Agent settings → AI providers…**. The dialog separates hosted usage from your own provider credentials.

## Tiddly AI

Sign in if prompted. Under **Tiddly AI**, check the number of tokens used this month and the allowance shown for your account. In a chat that offers model selection, choose **Tiddly AI** and an available model. Locked models and a depleted free budget can require an upgrade. Check billing terms before switching plans.

## Your own provider

Under **Your API keys**, choose the provider. Enter the key, or the base URL and any required key for a custom endpoint. Choose **Save**, then **Test** to check the model list. Keys are held in this device’s keychain. **Remove** clears the saved configuration on this device. To invalidate a credential, revoke it with the issuer.

## What leaves the device

A hosted request sends the prompt and included context through Tiddly’s service to the model provider. A provider you configure separately receives requests under its own terms. Review any note text included in the request before sending it. [Encrypted wiki sync](./privacy.md) does not extend to content you submit for model processing.

For plugin authors, see [Agents board extension points](../reference/plugins/tiddly-ai.md).
