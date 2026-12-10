"""Encode text with one installed WeMM snapshot. JSON lines are reserved for replies."""
import base64
import contextlib
import json
import os
from pathlib import Path
import socket
import sys

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"


def offline(*args, **kwargs):
    raise OSError("Network access is disabled for the local encoder")


socket.socket.connect = offline
socket.socket.connect_ex = offline
socket.socket.sendto = offline
socket.getaddrinfo = offline

snapshot = Path(sys.argv[1])
model = processor = torch = None


def encode(texts):
    global model, processor, torch
    if model is None:
        import torch
        from transformers import AutoModel, AutoProcessor

        if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
            raise RuntimeError("cuda")
        options = {"trust_remote_code": True, "local_files_only": True}
        processor = AutoProcessor.from_pretrained(snapshot, **options)
        model = AutoModel.from_pretrained(snapshot, dtype=torch.bfloat16, **options).cuda().eval()

    vectors = []
    with torch.inference_mode():
        for text in texts:
            messages = [{"role": "user", "content": [{"type": "text", "text": text}]}]
            prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=False)
            inputs = processor(text=prompt, return_tensors="pt").to("cuda")
            embedding = model.embedding(**inputs).reshape(-1)
            if embedding.numel() < 256:
                raise RuntimeError("Unexpected embedding size")
            vector = torch.nn.functional.normalize(embedding[:256].float(), dim=0)
            raw = vector.cpu().numpy().astype("<f4").tobytes()
            vectors.append(base64.b64encode(raw).decode("ascii"))
    return vectors


for line in sys.stdin:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            response = {"vectors": encode(json.loads(line))}
    except Exception as error:
        code = "cuda" if str(error) == "cuda" else "incompatible"
        print(f"Local encoder failed: {type(error).__name__}: {error}", file=sys.stderr)
        response = {"error": code}
    print(json.dumps(response), flush=True)
