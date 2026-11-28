//! One message-pumped apartment for Shell COM tasks, dialogs and owned OLE targets.
use crate::error::{msg, Result};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    mpsc, Arc, Mutex, OnceLock,
};
type Work = Box<dyn FnOnce() + Send>;
struct Wake {
    #[cfg(windows)]
    handle: isize,
}
impl Wake {
    fn new() -> Result<Self> {
        #[cfg(windows)]
        unsafe {
            let handle = windows_sys::Win32::System::Threading::CreateEventW(
                std::ptr::null(),
                0,
                0,
                std::ptr::null(),
            );
            if handle.is_null() {
                return Err(std::io::Error::last_os_error().into());
            }
            Ok(Self {
                handle: handle as isize,
            })
        }
        #[cfg(not(windows))]
        {
            Ok(Self {})
        }
    }
    fn signal(&self) {
        #[cfg(windows)]
        unsafe {
            windows_sys::Win32::System::Threading::SetEvent(self.handle as _);
        }
    }
}
impl Drop for Wake {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.handle as _);
        }
    }
}
struct Worker {
    sender: mpsc::Sender<Option<Work>>,
    wake: Arc<Wake>,
    thread: Option<std::thread::JoinHandle<()>>,
    requests: Arc<AtomicUsize>,
}
#[derive(Default)]
struct State {
    worker: Option<Worker>,
    stopped: bool,
}
static WORKER: OnceLock<Mutex<State>> = OnceLock::new();
struct Request(Arc<AtomicUsize>);
impl Drop for Request {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}
thread_local! {static CURRENT:std::cell::Cell<bool>=const{std::cell::Cell::new(false)};}
#[cfg(windows)]
fn receive(receiver: mpsc::Receiver<Option<Work>>, wake: Arc<Wake>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    'worker: loop {
        loop {
            match receiver.try_recv() {
                Ok(Some(work)) => work(),
                Ok(None) | Err(mpsc::TryRecvError::Disconnected) => break 'worker,
                Err(mpsc::TryRecvError::Empty) => break,
            }
        }
        unsafe {
            let mut message: MSG = std::mem::zeroed();
            while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            let handle = wake.handle as windows_sys::Win32::Foundation::HANDLE;
            MsgWaitForMultipleObjectsEx(1, &handle, u32::MAX, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        }
    }
}
#[cfg(not(windows))]
fn receive(receiver: mpsc::Receiver<Option<Work>>, _wake: Arc<Wake>) {
    while let Ok(Some(work)) = receiver.recv() {
        work();
    }
}
pub fn run<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    if CURRENT.with(|current| current.get()) {
        return work();
    }
    let (work_sender, wake, _request) = {
        let mut state = WORKER
            .get_or_init(Default::default)
            .lock()
            .map_err(|_| msg("Windows file services are unavailable"))?;
        if state.stopped {
            return Err(msg("Windows file services stopped"));
        }
        if state.worker.is_none() {
            let (sender, receiver) = mpsc::channel::<Option<Work>>();
            let (ready, initialized) = mpsc::sync_channel(1);
            let wake = Arc::new(Wake::new()?);
            let wake_thread = wake.clone();
            let thread = std::thread::Builder::new()
                .name("nabbit-shell-sta".into())
                .spawn(move || {
                    #[cfg(windows)]
                    let init = unsafe { windows::Win32::System::Ole::OleInitialize(None) }
                        .map_err(|e| e.to_string());
                    #[cfg(not(windows))]
                    let init: std::result::Result<(), String> = Ok(());
                    let success = init.is_ok();
                    let _ = ready.send(init);
                    if !success {
                        return;
                    }
                    CURRENT.with(|current| current.set(true));
                    receive(receiver, wake_thread);
                    #[cfg(windows)]
                    unsafe {
                        windows::Win32::System::Com::CoFreeUnusedLibrariesEx(0, None);
                        windows::Win32::System::Ole::OleUninitialize();
                        release_unused_heap_cache();
                    }
                })?;
            initialized
                .recv()
                .map_err(|e| msg(e.to_string()))?
                .map_err(msg)?;
            state.worker = Some(Worker {
                sender,
                wake,
                thread: Some(thread),
                requests: Arc::new(AtomicUsize::new(0)),
            });
        }
        let worker = state.worker.as_ref().expect("initialized Shell apartment");
        worker.requests.fetch_add(1, Ordering::AcqRel);
        (
            worker.sender.clone(),
            worker.wake.clone(),
            Request(worker.requests.clone()),
        )
    };
    let (response, receiver) = mpsc::sync_channel(1);
    // The request lease covers queued work as well as its execution/response.
    // A retiring apartment can never strand a caller or its COM work.
    work_sender
        .send(Some(Box::new(move || {
            let _ = response.send(work());
        })))
        .map_err(|_| msg("Windows file services stopped"))?;
    wake.signal();
    receiver
        .recv()
        .map_err(|_| msg("Windows file task stopped"))?
}
pub fn stop() {
    let worker = WORKER
        .get()
        .and_then(|state| state.lock().ok())
        .and_then(|mut state| {
            state.stopped = true;
            state.worker.take()
        });
    if let Some(worker) = worker {
        let _ = worker.sender.send(None);
        worker.wake.signal();
        join_worker(worker);
    }
}
fn join_worker(mut worker: Worker) {
    if !CURRENT.with(|current| current.get()) {
        if let Some(thread) = worker.thread.take() {
            let _ = thread.join();
        }
    }
}
/// Atomically exclude new submissions while checking apartment-owned resources.
/// The predicate runs on the STA and must only inspect its cached state.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn release_if_idle(can_release: impl FnOnce() -> bool + Send + 'static) -> bool {
    if CURRENT.with(|current| current.get()) {
        return false;
    }
    let Some(state) = WORKER.get() else {
        return false;
    };
    let Ok(mut state) = state.lock() else {
        return false;
    };
    let Some(worker) = state.worker.as_ref() else {
        return false;
    };
    if worker.requests.load(Ordering::Acquire) != 0 {
        return false;
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    if worker
        .sender
        .send(Some(Box::new(move || {
            let _ = sender.send(can_release());
        })))
        .is_err()
    {
        return false;
    }
    worker.wake.signal();
    if receiver.recv() != Ok(true) {
        return false;
    }
    let worker = state.worker.take().expect("checked Shell apartment");
    // Queue shutdown before allowing a new, independent apartment to start.
    let _ = worker.sender.send(None);
    worker.wake.signal();
    drop(state);
    join_worker(worker);
    true
}

#[cfg(windows)]
fn optimize_heap(heap: windows_sys::Win32::Foundation::HANDLE) -> std::io::Result<()> {
    // HeapOptimizeResources releases unused LFH caches; it does not discard
    // live allocations or force pages out of the process working set.
    #[repr(C)]
    struct Information {
        version: u32,
        flags: u32,
    }
    let information = Information {
        version: 1,
        flags: 0,
    };
    if unsafe {
        windows_sys::Win32::System::Memory::HeapSetInformation(
            heap,
            windows_sys::Win32::System::Memory::HeapOptimizeResources,
            (&information as *const Information).cast(),
            std::mem::size_of::<Information>(),
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
#[cfg(windows)]
pub(crate) fn release_unused_heap_cache() {
    if let Err(error) = optimize_heap(std::ptr::null_mut()) {
        eprintln!("Unused heap cache cleanup: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_release_obeys_owned_resource_predicate_and_restarts() {
        let first = run(|| Ok(std::thread::current().id())).unwrap();
        assert!(!release_if_idle(|| false));
        assert_eq!(first, run(|| Ok(std::thread::current().id())).unwrap());
        assert!(release_if_idle(|| true));
        let second = run(|| Ok(std::thread::current().id())).unwrap();
        assert_ne!(first, second);
        assert!(release_if_idle(|| true));
    }
    #[test]
    fn queued_work_prevents_apartment_release() {
        let (started, ready) = mpsc::sync_channel(1);
        let (finish, wait) = mpsc::sync_channel(1);
        let caller = std::thread::spawn(move || {
            run(move || {
                started.send(()).unwrap();
                wait.recv().unwrap();
                Ok(7)
            })
        });
        ready.recv().unwrap();
        assert!(!release_if_idle(|| panic!(
            "active work must prevent the probe"
        )));
        finish.send(()).unwrap();
        assert_eq!(caller.join().unwrap().unwrap(), 7);
        assert!(release_if_idle(|| true));
    }
    #[cfg(windows)]
    #[test]
    fn owned_heap_cache_optimization_preserves_live_allocations() {
        use windows_sys::Win32::System::Memory::*;
        unsafe {
            let heap = HeapCreate(0, 0, 0);
            assert!(!heap.is_null());
            let live = HeapAlloc(heap, 0, 4096).cast::<u8>();
            assert!(!live.is_null());
            live.write_bytes(0x5a, 4096);
            optimize_heap(heap).unwrap();
            assert!(std::slice::from_raw_parts(live, 4096)
                .iter()
                .all(|value| *value == 0x5a));
            assert_ne!(HeapFree(heap, 0, live.cast()), 0);
            assert_ne!(HeapDestroy(heap), 0);
        }
    }
}
