//! Standard, hover-only native tooltips. All calls and teardown stay on the UI
//! thread; the text buffer remains alive for the common control's lifetime.
use windows_sys::Win32::{
    Foundation::HWND,
    System::LibraryLoader::GetModuleHandleW,
    UI::{Controls::*, WindowsAndMessaging::*},
};
pub(super) struct Tooltip {
    hwnd: isize,
    owner: isize,
    text: Vec<u16>,
    enabled: bool,
}
impl Tooltip {
    pub fn new(owner: isize) -> Result<Self, String> {
        unsafe {
            let controls = INITCOMMONCONTROLSEX {
                dwSize: std::mem::size_of::<INITCOMMONCONTROLSEX>() as u32,
                dwICC: ICC_WIN95_CLASSES,
            };
            if InitCommonControlsEx(&controls) == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                TOOLTIPS_CLASSW,
                std::ptr::null(),
                WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                owner as HWND,
                std::ptr::null_mut(),
                GetModuleHandleW(std::ptr::null()),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let tooltip = Self {
                hwnd: hwnd as isize,
                owner,
                text: vec![0],
                enabled: false,
            };
            let info = tooltip.info();
            if SendMessageW(
                hwnd,
                TTM_ADDTOOLW,
                0,
                (&info as *const TTTOOLINFOW) as isize,
            ) == 0
            {
                return Err("The island tooltip could not be registered".into());
            }
            SendMessageW(hwnd, TTM_SETMAXTIPWIDTH, 0, 360);
            SendMessageW(hwnd, TTM_ACTIVATE, 0, 0);
            Ok(tooltip)
        }
    }
    fn info(&self) -> TTTOOLINFOW {
        TTTOOLINFOW {
            cbSize: std::mem::size_of::<TTTOOLINFOW>() as u32,
            uFlags: TTF_IDISHWND | TTF_SUBCLASS | TTF_TRANSPARENT,
            hwnd: self.owner as HWND,
            uId: self.owner as usize,
            lpszText: self.text.as_ptr().cast_mut(),
            ..unsafe { std::mem::zeroed() }
        }
    }
    pub fn update(&mut self, name: &str, enabled: bool) {
        if self.enabled == enabled
            && self
                .text
                .iter()
                .copied()
                .eq(name.encode_utf16().chain(Some(0)))
        {
            return;
        }
        self.enabled = enabled;
        let text = name.encode_utf16().chain(Some(0)).collect();
        let old = std::mem::replace(&mut self.text, text);
        let info = self.info();
        unsafe {
            // Dismiss any previous title before replacing the retained buffer.
            SendMessageW(self.hwnd as HWND, TTM_POP, 0, 0);
            SendMessageW(
                self.hwnd as HWND,
                TTM_UPDATETIPTEXTW,
                0,
                (&info as *const TTTOOLINFOW) as isize,
            );
            SendMessageW(self.hwnd as HWND, TTM_ACTIVATE, usize::from(enabled), 0);
        }
        drop(old);
    }
    // Called by the isolated acceptance worker on the UI thread. Read the
    // common control itself; never pass an application pointer across processes.
    pub fn current_text(&self) -> String {
        let mut text = vec![0u16; self.text.len().max(1)];
        let mut info = self.info();
        info.lpszText = text.as_mut_ptr();
        unsafe {
            SendMessageW(
                self.hwnd as HWND,
                TTM_GETTEXTW,
                text.len(),
                (&mut info as *mut TTTOOLINFOW) as isize,
            );
        }
        String::from_utf16_lossy(&text[..text.iter().position(|ch| *ch == 0).unwrap_or(text.len())])
    }
}
impl Drop for Tooltip {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.hwnd as HWND);
        }
    }
}
