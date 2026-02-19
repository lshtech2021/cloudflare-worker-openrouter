from openai import OpenAI

client = OpenAI(
    base_url="https://openrouter-api.workers.dev/api/v1",
    api_key="<YOUR_CLIENT_TOKEN>",   # validated by the Worker
)

# Streaming completion — chunks arrive in real time
stream = client.chat.completions.create(
    model="minimax/minimax-m2.5",
    messages=[{"role": "user", "content": "Hello!"}],
    stream=True,
)

for chunk in stream:
    delta = chunk.choices[0].delta
    if delta.content:
        print(delta.content, end="", flush=True)