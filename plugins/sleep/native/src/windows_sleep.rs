use windows::{
    core::{Error, Owned, Result, PCWSTR},
    Win32::{
        Foundation::{GetLastError, ERROR_SUCCESS, HANDLE, LUID},
        Security::{
            AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES,
            SE_PRIVILEGE_ENABLED, SE_SHUTDOWN_NAME, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES,
            TOKEN_QUERY,
        },
        System::{
            Power::SetSuspendState,
            Threading::{GetCurrentProcess, OpenProcessToken},
        },
    },
};

pub fn sleep() -> Result<()> {
    enable_sleep_privilege()?;
    unsafe {
        if !SetSuspendState(false, false, false) {
            return Err(Error::from_thread());
        }
    }
    Ok(())
}

fn enable_sleep_privilege() -> Result<()> {
    unsafe {
        let mut handle = HANDLE::default();
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut handle,
        )?;
        let token = Owned::new(handle);
        let mut luid = LUID::default();
        LookupPrivilegeValueW(PCWSTR::null(), SE_SHUTDOWN_NAME, &mut luid)?;
        let privileges = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        AdjustTokenPrivileges(*token, false, Some(&privileges), 0, None, None)?;
        let status = GetLastError();
        if status != ERROR_SUCCESS {
            return Err(status.into());
        }
    }
    Ok(())
}
