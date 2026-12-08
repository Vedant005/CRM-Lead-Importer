export type LLMProvider = "groq" | "openai" | "anthropic" | "gemini";

export interface ProviderConfig {
  provider: LLMProvider;
  apiKey?: string;
  model: string;
  baseUrl?: string;
}

export interface LLMCallResult {
  content: string;
  model: string;
  provider: LLMProvider;
  totalTokens: number;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  initialDelayMs = 1000
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = initialDelayMs * Math.pow(2, attempt - 1) + Math.random() * 300;
        await new Promise((res) => setTimeout(res, delay));
      }
    }
  }
  throw lastError;
}

export class ModelRouter {
  private providers: ProviderConfig[];

  constructor(providers?: ProviderConfig[]) {
    this.providers = providers && providers.length > 0 ? providers : ModelRouter.fromEnv();
  }

  static fromEnv(): ProviderConfig[] {
    const configs: ProviderConfig[] = [];
    const groqKey = process.env.GROQ_API_KEY;
    if (groqKey && groqKey !== "your_groq_api_key_here") {
      configs.push({
        provider: "groq",
        apiKey: groqKey,
        model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
        baseUrl: "https://api.groq.com/openai/v1",
      });
    }
    if (process.env.OPENAI_API_KEY) {
      configs.push({
        provider: "openai",
        apiKey: process.env.OPENAI_API_KEY,
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        baseUrl: "https://api.openai.com/v1",
      });
    }
    if (process.env.GEMINI_API_KEY) {
      configs.push({
        provider: "gemini",
        apiKey: process.env.GEMINI_API_KEY,
        model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
      });
    }
    if (process.env.ANTHROPIC_API_KEY) {
      configs.push({
        provider: "anthropic",
        apiKey: process.env.ANTHROPIC_API_KEY,
        model: process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest",
      });
    }
    return configs;
  }

  hasAvailableProvider(): boolean {
    return this.providers.length > 0;
  }

  getPrimaryInfo(): { provider: string; model: string; hasApiKey: boolean } {
    if (this.providers.length === 0) {
      return {
        provider: "heuristic-only",
        model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
        hasApiKey: false,
      };
    }
    return {
      provider: this.providers[0].provider,
      model: this.providers[0].model,
      hasApiKey: true,
    };
  }

  async completeJson(systemPrompt: string, userPrompt: string): Promise<LLMCallResult> {
    if (this.providers.length === 0) {
      throw new Error("No LLM provider API keys configured");
    }
    let lastErr: unknown;
    for (const cfg of this.providers) {
      try {
        return await withRetry(() => this.callProvider(cfg, systemPrompt, userPrompt), 2, 1000);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  private async callProvider(
    cfg: ProviderConfig,
    systemPrompt: string,
    userPrompt: string
  ): Promise<LLMCallResult> {
    if (cfg.provider === "groq" || cfg.provider === "openai") {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`${cfg.provider} HTTP ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as {
        choices: Array<{ message: { content: string } }>;
        usage?: { total_tokens?: number };
      };
      return {
        content: data.choices[0]?.message?.content || "{}",
        model: cfg.model,
        provider: cfg.provider,
        totalTokens: data.usage?.total_tokens || 0,
      };
    }

    if (cfg.provider === "gemini") {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent?key=${cfg.apiKey}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) throw new Error(`gemini HTTP ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { totalTokenCount?: number };
      };
      return {
        content: data.candidates?.[0]?.content?.parts?.[0]?.text || "{}",
        model: cfg.model,
        provider: "gemini",
        totalTokens: data.usageMetadata?.totalTokenCount || 0,
      };
    }

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.apiKey || "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 4096,
        temperature: 0.1,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    if (!res.ok) throw new Error(`anthropic HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    return {
      content: data.content?.[0]?.text || "{}",
      model: cfg.model,
      provider: "anthropic",
      totalTokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
    };
  }
}
