# Local Zib MCP server (stdio). No secrets needed to start.
FROM python:3.12-slim
WORKDIR /app
COPY . /app
RUN pip install --no-cache-dir . && useradd -m zib
USER zib
ENTRYPOINT ["zib-vault"]
