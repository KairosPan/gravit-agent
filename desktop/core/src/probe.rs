//! Whether anything answers HTTP on a loopback port: one `GET`, any status.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

/// One `GET <path>` to `127.0.0.1:<port>` with `Host: 127.0.0.1:<port>` and `Connection: close`; true when the
/// reply starts with `HTTP/1.`, whatever its status; false on a refused connection, a timeout, or anything else.
/// `timeout` bounds the connect, each write and each read. Blocking.
pub fn answers(port: u16, path: &str, timeout: Duration) -> bool {
    ask(port, path, timeout).unwrap_or(false)
}

fn ask(port: u16, path: &str, timeout: Duration) -> std::io::Result<bool> {
    const START: &[u8] = b"HTTP/1.";
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    let request =
        format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes())?;
    let mut head = [0u8; START.len()];
    let mut got = 0;
    while got < head.len() {
        let n = stream.read(&mut head[got..])?;
        if n == 0 {
            return Ok(false);
        }
        got += n;
    }
    Ok(head == START)
}
