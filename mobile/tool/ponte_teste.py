"""Permite ao emulador de teste usar o DNS e a rede do runner para o site público."""
import asyncio

ALLOWED = {"levago.pages.dev", "fonts.googleapis.com", "fonts.gstatic.com"}


async def copy(source, target):
    try:
        while data := await source.read(65536):
            target.write(data)
            await target.drain()
    finally:
        target.close()


async def handle(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10)
        method, address, _ = head.partition(b"\r\n")[0].decode().split()
        host, _, port = address.partition(":")
        if method != "CONNECT" or host not in ALLOWED or port != "443":
            writer.write(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
            return
        remote, sink = await asyncio.wait_for(asyncio.open_connection(host, 443), timeout=15)
        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        await writer.drain()
        print(f"TLS para {host}", flush=True)
        await asyncio.gather(copy(reader, sink), copy(remote, writer))
    except (ValueError, OSError, asyncio.TimeoutError, asyncio.IncompleteReadError) as e:
        print(type(e).__name__, flush=True)
    finally:
        writer.close()


async def main():
    server = await asyncio.start_server(handle, "127.0.0.1", 8834)
    async with server:
        await server.serve_forever()


asyncio.run(main())
