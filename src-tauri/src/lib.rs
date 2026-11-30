use std::path::Path;
use std::sync::Mutex;
use serde_json::Value;
use tauri::{
  AppHandle, Emitter, LogicalSize, Manager, Size, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

struct PendingOpenFiles(Mutex<Vec<String>>);

fn is_audio_file_arg(arg: &str) -> bool {
  if arg.starts_with('-') {
    return false;
  }
  let path = Path::new(arg);
  if !path.is_file() {
    return false;
  }
  matches!(
    path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
    Some("mp3" | "m4a" | "wav" | "flac" | "ogg" | "aac" | "opus" | "weba" | "wma")
  )
}

fn collect_audio_args<I, S>(args: I) -> Vec<String>
where
  I: IntoIterator<Item = S>,
  S: AsRef<str>,
{
  args
    .into_iter()
    .map(|s| s.as_ref().to_string())
    .filter(|s| is_audio_file_arg(s))
    .collect()
}

#[tauri::command]
fn consume_pending_open_files(state: tauri::State<'_, PendingOpenFiles>) -> Vec<String> {
  if let Ok(mut pending) = state.0.lock() {
    std::mem::take(&mut *pending)
  } else {
    Vec::new()
  }
}

#[tauri::command]
fn open_desktop_popup(app: AppHandle) -> Result<bool, String> {
  if let Some(existing) = app.get_webview_window("mini-player") {
    let _ = existing.show();
    let _ = existing.unminimize();
    let _ = existing.set_focus();
    return Ok(true);
  }

  WebviewWindowBuilder::new(
    &app,
    "mini-player",
    WebviewUrl::App("index.html?mode=mini-player".into()),
  )
  .title("Prism Music Mini")
  .inner_size(340.0, 256.0)
  .center()
  .resizable(false)
  .decorations(false)
  .always_on_top(true)
  .skip_taskbar(true)
  .visible(true)
  .build()
  .map_err(|e| e.to_string())?;

  Ok(true)
}

#[tauri::command]
fn close_desktop_popup(app: AppHandle) -> Result<(), String> {
  if let Some(win) = app.get_webview_window("mini-player") {
    win.close().map_err(|e| e.to_string())?;
  }
  Ok(())
}

#[tauri::command]
fn resize_desktop_popup(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
  if let Some(win) = app.get_webview_window("mini-player") {
    win.set_size(Size::Logical(LogicalSize::new(width, height)))
      .map_err(|e| e.to_string())?;
  }
  Ok(())
}

#[tauri::command]
fn focus_main_window(app: AppHandle) -> Result<(), String> {
  if let Some(main) = app.get_webview_window("main") {
    let _ = main.unminimize();
    let _ = main.show();
    let _ = main.set_focus();
  }
  Ok(())
}

#[tauri::command]
fn start_current_window_dragging(window: tauri::WebviewWindow) -> Result<(), String> {
  window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn relay_mini_player_state(app: AppHandle, state: Value) -> Result<(), String> {
  app
    .emit_to("mini-player", "mini-player-state", state)
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn relay_mini_player_tick(app: AppHandle, tick: Value) -> Result<(), String> {
  app
    .emit_to("mini-player", "mini-player-tick", tick)
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn relay_mini_player_action(app: AppHandle, action: Value) -> Result<(), String> {
  app
    .emit_to("main", "mini-player-action", action)
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
mod win_taskbar {
  use tauri::{AppHandle, Emitter, Manager};
  use windows::core::w;
  use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
  use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
  };
  use windows::Win32::UI::Shell::{
    DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetCurrentProcessExplicitAppUserModelID,
    SetWindowSubclass, TaskbarList, THBF_DISABLED, THBF_ENABLED, THB_FLAGS, THB_ICON,
    THB_TOOLTIP, THUMBBUTTON,
  };
  use windows::Win32::UI::WindowsAndMessaging::{
    ChangeWindowMessageFilterEx, CreateIcon, DestroyIcon, PostMessageW, RegisterWindowMessageW,
    HICON, MSGFLT_ALLOW, WM_APP, WM_COMMAND, WM_NCDESTROY,
  };

  const BTN_PREV_ID: u32 = 1001;
  const BTN_TOGGLE_ID: u32 = 1002;
  const BTN_NEXT_ID: u32 = 1003;
  const THBN_CLICKED: u16 = 0x1800;
  const SUBCLASS_ID: usize = 4201;
  const WM_INIT_THUMBBAR: u32 = WM_APP + 101;
  const WM_UPDATE_THUMBBAR: u32 = WM_APP + 102;

  #[derive(Clone, Copy)]
  enum GlyphKind {
    Prev,
    Play,
    Pause,
    Next,
  }

  struct ThumbBarData {
    app_handle: AppHandle,
    taskbar_created_msg: u32,
    taskbar_list: Option<ITaskbarList3>,
    prev_icon: HICON,
    play_icon: HICON,
    pause_icon: HICON,
    next_icon: HICON,
    has_song: bool,
    is_playing: bool,
  }

  fn point_in_triangle(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32, cx: f32, cy: f32) -> bool {
    let d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    let d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    let d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    let has_neg = (d1 < 0.0) || (d2 < 0.0) || (d3 < 0.0);
    let has_pos = (d1 > 0.0) || (d2 > 0.0) || (d3 > 0.0);
    !(has_neg && has_pos)
  }

  fn create_glyph_icon(kind: GlyphKind) -> HICON {
    let mut bgra = [0u8; 16 * 16 * 4];
    let and_mask = [0u8; 16 * 2];

    for y in 0..16 {
      for x in 0..16 {
        let fx = x as f32 + 0.5;
        let fy = y as f32 + 0.5;
        let on = match kind {
          GlyphKind::Prev => {
            (x >= 2 && x <= 3 && y >= 3 && y <= 12)
              || point_in_triangle(fx, fy, 4.5, 8.0, 13.5, 2.5, 13.5, 13.5)
          }
          GlyphKind::Next => {
            (x >= 12 && x <= 13 && y >= 3 && y <= 12)
              || point_in_triangle(fx, fy, 11.5, 8.0, 2.5, 2.5, 2.5, 13.5)
          }
          GlyphKind::Play => point_in_triangle(fx, fy, 4.0, 2.5, 4.0, 13.5, 13.5, 8.0),
          GlyphKind::Pause => {
            ((x >= 3 && x <= 5) || (x >= 10 && x <= 12)) && (y >= 3 && y <= 12)
          }
        };

        if on {
          let idx = (y * 16 + x) * 4;
          bgra[idx] = 255;
          bgra[idx + 1] = 255;
          bgra[idx + 2] = 255;
          bgra[idx + 3] = 255;
        }
      }
    }

    unsafe {
      CreateIcon(None, 16, 16, 1, 32, and_mask.as_ptr(), bgra.as_ptr())
        .unwrap_or(HICON(std::ptr::null_mut()))
    }
  }

  fn make_button(id: u32, icon: HICON, tip: &str, enabled: bool) -> THUMBBUTTON {
    let mut btn = THUMBBUTTON {
      dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
      iId: id,
      iBitmap: 0,
      hIcon: icon,
      szTip: [0; 260],
      dwFlags: if enabled { THBF_ENABLED } else { THBF_DISABLED },
    };
    let wide: Vec<u16> = tip.encode_utf16().chain(std::iter::once(0)).collect();
    let len = wide.len().min(btn.szTip.len());
    btn.szTip[..len].copy_from_slice(&wide[..len]);
    btn
  }

  fn build_buttons(data: &ThumbBarData) -> [THUMBBUTTON; 3] {
    let play_icon = if data.is_playing { data.pause_icon } else { data.play_icon };
    let play_tip = if data.is_playing { "Pause" } else { "Play" };
    [
      make_button(BTN_PREV_ID, data.prev_icon, "Previous", data.has_song),
      make_button(BTN_TOGGLE_ID, play_icon, play_tip, data.has_song),
      make_button(BTN_NEXT_ID, data.next_icon, "Next", data.has_song),
    ]
  }

  unsafe extern "system" fn thumbbar_subclass_proc(
    hwnd: HWND,
    umsg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    uidsubclass: usize,
    dwrefdata: usize,
  ) -> LRESULT {
    if dwrefdata == 0 {
      return unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) };
    }
    let data = unsafe { &mut *(dwrefdata as *mut ThumbBarData) };

    if umsg == WM_NCDESTROY {
      unsafe {
        let _ = RemoveWindowSubclass(hwnd, Some(thumbbar_subclass_proc), uidsubclass);
        if !data.prev_icon.is_invalid() {
          let _ = DestroyIcon(data.prev_icon);
        }
        if !data.play_icon.is_invalid() {
          let _ = DestroyIcon(data.play_icon);
        }
        if !data.pause_icon.is_invalid() {
          let _ = DestroyIcon(data.pause_icon);
        }
        if !data.next_icon.is_invalid() {
          let _ = DestroyIcon(data.next_icon);
        }
        drop(Box::from_raw(dwrefdata as *mut ThumbBarData));
      }
      return unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) };
    }

    if (data.taskbar_created_msg != 0 && umsg == data.taskbar_created_msg) || umsg == WM_INIT_THUMBBAR {
      if umsg == data.taskbar_created_msg || data.taskbar_list.is_none() {
        unsafe {
          let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
          if let Ok(tl) = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER) {
            if tl.HrInit().is_ok() {
              let buttons = build_buttons(data);
              let _ = tl.ThumbBarAddButtons(hwnd, &buttons);
              data.taskbar_list = Some(tl);
            }
          }
        }
      }
      return unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) };
    }

    if umsg == WM_UPDATE_THUMBBAR {
      data.has_song = wparam.0 != 0;
      data.is_playing = lparam.0 != 0;
      if let Some(ref tl) = data.taskbar_list {
        let buttons = build_buttons(data);
        unsafe {
          let _ = tl.ThumbBarUpdateButtons(hwnd, &buttons);
        }
      }
      return LRESULT(0);
    }

    if umsg == WM_COMMAND {
      let w = wparam.0;
      let hi = ((w >> 16) & 0xffff) as u16;
      let lo = (w & 0xffff) as u16;
      if hi == THBN_CLICKED {
        let action = match lo as u32 {
          BTN_PREV_ID => Some("prev"),
          BTN_TOGGLE_ID => Some("toggle"),
          BTN_NEXT_ID => Some("next"),
          _ => None,
        };
        if let Some(act) = action {
          let _ = data.app_handle.emit("taskbar-media-action", act);
          return LRESULT(0);
        }
      }
    }

    unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) }
  }

  pub fn init_windows_integration(app: &tauri::App) {
    unsafe {
      let _ = SetCurrentProcessExplicitAppUserModelID(w!("com.prism.music"));
    }

    let Some(window) = app.get_webview_window("main") else {
      return;
    };
    let Ok(raw_hwnd) = window.hwnd() else {
      return;
    };
    let hwnd = HWND(raw_hwnd.0 as _);

    unsafe {
      let taskbar_created_msg = RegisterWindowMessageW(w!("TaskbarButtonCreated"));
      if taskbar_created_msg != 0 {
        let _ = ChangeWindowMessageFilterEx(hwnd, taskbar_created_msg, MSGFLT_ALLOW, None);
      }

      let data = Box::new(ThumbBarData {
        app_handle: app.handle().clone(),
        taskbar_created_msg,
        taskbar_list: None,
        prev_icon: create_glyph_icon(GlyphKind::Prev),
        play_icon: create_glyph_icon(GlyphKind::Play),
        pause_icon: create_glyph_icon(GlyphKind::Pause),
        next_icon: create_glyph_icon(GlyphKind::Next),
        has_song: false,
        is_playing: false,
      });
      let ptr = Box::into_raw(data) as usize;

      if SetWindowSubclass(hwnd, Some(thumbbar_subclass_proc), SUBCLASS_ID, ptr).as_bool() {
        let _ = PostMessageW(hwnd, WM_INIT_THUMBBAR, WPARAM(0), LPARAM(0));
      } else {
        drop(Box::from_raw(ptr as *mut ThumbBarData));
      }
    }
  }

  pub fn update_taskbar_playback_state(app: &AppHandle, has_song: bool, is_playing: bool) {
    if let Some(window) = app.get_webview_window("main") {
      if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0 as _);
        unsafe {
          let _ = PostMessageW(
            hwnd,
            WM_UPDATE_THUMBBAR,
            WPARAM(if has_song { 1 } else { 0 }),
            LPARAM(if is_playing { 1 } else { 0 }),
          );
        }
      }
    }
  }
}

#[tauri::command]
fn set_taskbar_playback_state(app: tauri::AppHandle, has_song: bool, is_playing: bool) {
  #[cfg(target_os = "windows")]
  win_taskbar::update_taskbar_playback_state(&app, has_song, is_playing);
  #[cfg(not(target_os = "windows"))]
  let _ = (app, has_song, is_playing);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let startup_audio_files = collect_audio_args(std::env::args().skip(1));

  tauri::Builder::default()
    .manage(PendingOpenFiles(Mutex::new(startup_audio_files)))
    .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
      let opened = collect_audio_args(argv.iter().skip(1));
      if !opened.is_empty() {
        let _ = app.emit("open-files", opened);
      }
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
      }
    }))
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_opener::init())
    .on_window_event(|window, event| {
      if let WindowEvent::Destroyed = event {
        let label = window.label();
        if label == "mini-player" {
          let _ = window.app_handle().emit_to("main", "mini-player-closed", ());
        } else if label == "main" {
          if let Some(mini) = window.app_handle().get_webview_window("mini-player") {
            let _ = mini.close();
          }
        }
      }
    })
    .invoke_handler(tauri::generate_handler![
      consume_pending_open_files,
      set_taskbar_playback_state,
      open_desktop_popup,
      close_desktop_popup,
      resize_desktop_popup,
      focus_main_window,
      start_current_window_dragging,
      relay_mini_player_state,
      relay_mini_player_tick,
      relay_mini_player_action
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      #[cfg(target_os = "windows")]
      win_taskbar::init_windows_integration(app);

      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}