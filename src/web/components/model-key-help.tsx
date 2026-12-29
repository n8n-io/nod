import type { ModelProvider } from '../../shared/models';
import { modelProviderInfo } from '../../shared/models';

export function ModelKeyHelp({
  provider,
  className = 'model-key-note',
}: {
  provider: ModelProvider;
  className?: string;
}) {
  const info = modelProviderInfo[provider];
  return (
    <>
      <p className={className}>
        <a href={`https://${info.keyUrl}`} target="_blank" rel="noreferrer">
          Get API key
        </a>
        {info.catalog === 'bundled' && ' Access is checked after you select a model.'}
      </p>
      {provider === 'google' && (
        <p className={className}>
          Gemini 4 Hydrogen and Gemini 3.8 Flash include{' '}
          <a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">
            limited free access
          </a>{' '}
          (with{' '}
          <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">
            different data-use terms
          </a>
          ). Gemini 4 Carbon and Neon require paid API access. Google sign-in and AI app plans are
          separate from API access.
        </p>
      )}
      {provider === 'cloudflare-workers-ai' && (
        <p className={className}>
          Use a token with Workers AI Read and Edit permissions.{' '}
          <a
            href="https://developers.cloudflare.com/workers-ai/get-started/rest-api/"
            target="_blank"
            rel="noreferrer"
          >
            Token setup
          </a>
        </p>
      )}
      {provider === 'cloudflare-ai-gateway' && (
        <p className={className}>
          Use a token with AI Gateway Read and Run permissions. Add Read to tokens created from the
          gateway.{' '}
          <a
            href="https://developers.cloudflare.com/ai-gateway/configuration/authentication/"
            target="_blank"
            rel="noreferrer"
          >
            Token setup
          </a>
        </p>
      )}
    </>
  );
}
