use gravit_desktop_core::probe::answers;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

#[test]
fn an_http_reply_answers_whatever_its_status() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let mut request = Vec::new();
        let mut buf = [0u8; 1024];
        while !request.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = socket.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            request.extend_from_slice(&buf[..n]);
        }
        socket
            .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n")
            .unwrap();
        String::from_utf8(request).unwrap()
    });
    assert!(answers(
        port,
        "/data/desk/status",
        Duration::from_millis(1500)
    ));
    let request = server.join().unwrap();
    assert!(
        request.starts_with("GET /data/desk/status HTTP/1.1\r\n"),
        "{request:?}"
    );
    assert!(
        request.contains(&format!("Host: 127.0.0.1:{port}")),
        "{request:?}"
    );
}

#[test]
fn a_silent_listener_does_not_answer_within_the_timeout() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let server = thread::spawn(move || {
        let (socket, _) = listener.accept().unwrap();
        // Keep the accepted socket open, saying nothing, until the assertion has run.
        let _ = done_rx.recv();
        drop(socket);
    });
    let started = Instant::now();
    let answered = answers(port, "/data/desk/status", Duration::from_millis(200));
    let took = started.elapsed();
    assert!(!answered);
    assert!(took < Duration::from_millis(500), "{took:?}");
    done_tx.send(()).unwrap();
    server.join().unwrap();
}

#[test]
fn a_closed_port_does_not_answer() {
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    assert!(!answers(port, "/api/health", Duration::from_millis(1500)));
}
