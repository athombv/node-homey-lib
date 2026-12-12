'use strict';

const assert = require('assert');
const { getReviewClient } = require('../lib/AIReviewer/clients');
const { SUBMIT_REVIEW_TOOL } = require('../lib/AIReviewer/schema');

const request = {
  systemPrompt: 'Review the submitted app.',
  userContent: [
    { type: 'text', text: 'App source' },
    { type: 'image_url', url: 'https://example.com/image.png' },
    { type: 'image_url', url: 'data:image/png;base64,AAAA' },
  ],
  toolSchema: SUBMIT_REVIEW_TOOL,
};

const call = {
  type: 'function_call',
  name: 'submit_review',
  arguments: JSON.stringify({ findings: [], verdict: 'approve' }),
};

describe('OpenAI review client', function() {
  let client;

  beforeEach(function() {
    // The optional OpenAI SDK cannot load on Node 12.
    if (Number(process.versions.node.split('.')[0]) < 16) this.skip();

    client = getReviewClient({ modelString: 'openai/gpt-6-luna', apiKey: 'test' });
  });

  it('sends a single multimodal Responses request and accounts for reasoning tokens', async function() {
    client._client.responses.create = async body => {
      assert.deepStrictEqual(body, {
        model: 'gpt-6-luna',
        reasoning: { effort: 'medium' },
        max_output_tokens: 16000,
        store: false,
        prompt_cache_options: { mode: 'explicit' },
        instructions: request.systemPrompt,
        input: [{
          role: 'user',
          content: [
            { type: 'input_text', text: 'App source' },
            { type: 'input_image', image_url: 'https://example.com/image.png' },
            { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
          ],
        }],
        tools: [{
          type: 'function',
          name: 'submit_review',
          description: SUBMIT_REVIEW_TOOL.description,
          parameters: SUBMIT_REVIEW_TOOL.input_schema,
          strict: false,
        }],
        tool_choice: { type: 'function', name: 'submit_review' },
        parallel_tool_calls: false,
      });

      return {
        id: 'resp_test',
        model: 'gpt-6-luna-snapshot',
        status: 'completed',
        output: [{ type: 'reasoning' }, call],
        usage: {
          input_tokens: 1000,
          input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 },
          output_tokens: 350,
          output_tokens_details: { reasoning_tokens: 250 },
        },
      };
    };

    const result = await client.review(request);
    assert.deepStrictEqual(result, {
      findings: [],
      verdict: 'approve',
      model: 'gpt-6-luna-snapshot',
      providerSessionId: 'resp_test',
      tokensUsed: {
        input: 700,
        output: 350,
        cacheRead: 200,
        cacheCreate: 100,
      },
    });
  });

  it('keeps the previous GPT-5.4 reasoning and caching defaults for rollback', async function() {
    const previous = getReviewClient({ modelString: 'openai/gpt-5.4', apiKey: 'test' });
    previous._client.responses.create = async body => {
      assert.strictEqual(body.reasoning, undefined);
      assert.strictEqual(body.prompt_cache_options, undefined);
      return { status: 'completed', output: [call] };
    };

    const result = await previous.review(request);
    assert.strictEqual(result.model, 'gpt-5.4');
    assert.deepStrictEqual(result.tokensUsed, {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheCreate: 0,
    });
  });

  it('never accepts a partial review, even with parseable arguments', async function() {
    client._client.responses.create = async () => {
      return { status: 'incomplete', incomplete_details: { reason: 'max_messages' }, output: [call] };
    };

    await assert.rejects(client.review(request), /incomplete.*max_messages/);
  });

  it('rejects missing, unexpected and duplicate calls', async function() {
    for (const output of [[], [{ ...call, name: 'other' }], [call, call]]) {
      client._client.responses.create = async () => {
        return { status: 'completed', output };
      };

      await assert.rejects(client.review(request), /exactly one OpenAI submit_review/);
    }
  });

  it('rejects malformed function arguments', async function() {
    client._client.responses.create = async () => {
      return { status: 'completed', output: [{ ...call, arguments: '{' }] };
    };

    await assert.rejects(client.review(request), /submit_review arguments were not valid JSON/);
  });
});
