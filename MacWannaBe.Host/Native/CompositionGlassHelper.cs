using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using Windows.Foundation;
using Windows.Graphics.Effects;
using Windows.UI.Composition;
using Windows.UI.Composition.Desktop;
using WinRT;

namespace MacWannaBe.Host.Native;

/// <summary>
/// Shared Windows 11 DirectComposition (Windows.UI.Composition) compositor and
/// hardware-accelerated real-time HostBackdrop GaussianBlur brushes.
/// Shared across compact overlay strip windows so only one Compositor and one pair
/// of D2D1 blur effect brushes are allocated for the entire application.
/// </summary>
public static class CompositionGlassHelper
{
    private const int DWMWA_USE_HOSTBACKDROPBRUSH = 17;

    private static IntPtr s_dispatcherQueueController;
    private static Compositor? s_compositor;
    private static CompositionEffectBrush? s_frostedBrush;
    private static CompositionEffectBrush? s_liquidBrush;

    public static Compositor GetSharedCompositor()
    {
        EnsureDispatcherQueue();
        if (s_compositor is null)
        {
            s_compositor = new Compositor();
            var hostBackdrop = s_compositor.CreateHostBackdropBrush();
            s_frostedBrush = CreateGaussianBlurBrush(s_compositor, hostBackdrop, blurAmount: 20f);
            s_liquidBrush = CreateGaussianBlurBrush(s_compositor, hostBackdrop, blurAmount: 7.5f);
        }
        return s_compositor;
    }

    public static CompositionEffectBrush? GetBrushForTheme(string theme)
    {
        GetSharedCompositor();
        return theme switch
        {
            "frosted" => s_frostedBrush,
            "liquid" => s_liquidBrush,
            _ => null
        };
    }

    public static void EnableWindowHostBackdrop(IntPtr hwnd)
    {
        try
        {
            int useHost = 1;
            DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, ref useHost, sizeof(int));

            var accent = new AccentPolicy
            {
                AccentState = 5, // ACCENT_ENABLE_HOSTBACKDROP
                AccentFlags = 0,
                GradientColor = 0,
                AnimationId = 0
            };
            int sz = Marshal.SizeOf(accent);
            IntPtr ptr = Marshal.AllocHGlobal(sz);
            try
            {
                Marshal.StructureToPtr(accent, ptr, false);
                var data = new WindowCompositionAttribData
                {
                    Attrib = 19, // WCA_ACCENT_POLICY
                    pvData = ptr,
                    cbData = sz
                };
                SetWindowCompositionAttribute(hwnd, ref data);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }
        catch
        {
            // Keep app running cleanly on legacy Windows builds
        }
    }

    public static unsafe DesktopWindowTarget? CreateDesktopWindowTarget(Compositor compositor, IntPtr hwnd, bool isTopmost)
    {
        IntPtr compPtr = MarshalInspectable<Compositor>.FromManaged(compositor);
        try
        {
            Guid iidDesktopInterop = new("29E691FA-4567-4DCA-B319-D0F207EB6807");
            int hr = Marshal.QueryInterface(compPtr, in iidDesktopInterop, out IntPtr interopPtr);
            if (hr != 0 || interopPtr == IntPtr.Zero) return null;
            try
            {
                // ICompositorDesktopInterop::CreateDesktopWindowTarget is vtable slot 3
                IntPtr* vtbl = *(IntPtr**)interopPtr;
                var createFn = (delegate* unmanaged[Stdcall]<IntPtr, IntPtr, int, IntPtr*, int>)vtbl[3];
                IntPtr targetPtr = IntPtr.Zero;
                hr = createFn(interopPtr, hwnd, isTopmost ? 1 : 0, &targetPtr);
                if (hr != 0 || targetPtr == IntPtr.Zero) return null;
                try
                {
                    return MarshalInspectable<DesktopWindowTarget>.FromAbi(targetPtr);
                }
                finally
                {
                    Marshal.Release(targetPtr);
                }
            }
            finally
            {
                Marshal.Release(interopPtr);
            }
        }
        finally
        {
            Marshal.Release(compPtr);
        }
    }

    private static void EnsureDispatcherQueue()
    {
        if (s_dispatcherQueueController != IntPtr.Zero) return;
        var opts = new DispatcherQueueOptions
        {
            dwSize = Marshal.SizeOf<DispatcherQueueOptions>(),
            threadType = 2,    // DQTYPE_THREAD_CURRENT
            apartmentType = 2  // DQTAT_COM_STA
        };
        CreateDispatcherQueueController(opts, out s_dispatcherQueueController);
    }

    private static CompositionEffectBrush? CreateGaussianBlurBrush(
        Compositor compositor,
        CompositionBackdropBrush hostBackdrop,
        float blurAmount)
    {
        try
        {
            var eff = new RawGaussianBlurEffect(blurAmount, new CompositionEffectSourceParameter("Backdrop"));
            IntPtr effectPtr = eff.GetGraphicsEffectPtr();
            var igEffect = MarshalInterface<IGraphicsEffect>.FromAbi(effectPtr);
            Marshal.Release(effectPtr);

            var factory = compositor.CreateEffectFactory(igEffect);
            var brush = factory.CreateBrush();
            brush.SetSourceParameter("Backdrop", hostBackdrop);
            return brush;
        }
        catch
        {
            return null;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DispatcherQueueOptions
    {
        public int dwSize;
        public int threadType;
        public int apartmentType;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct AccentPolicy
    {
        public int AccentState;
        public int AccentFlags;
        public int GradientColor;
        public int AnimationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowCompositionAttribData
    {
        public int Attrib;
        public IntPtr pvData;
        public int cbData;
    }

    [DllImport("CoreMessaging.dll")]
    private static extern int CreateDispatcherQueueController(DispatcherQueueOptions options, out IntPtr controller);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("user32.dll")]
    private static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttribData data);

    /// <summary>
    /// Minimal native COM CCW implementing IGraphicsEffect + IGraphicsEffectSource +
    /// IGraphicsEffectD2D1Interop for Direct2D CLSID_D2D1GaussianBlur with zero NuGet packages.
    /// </summary>
    private unsafe sealed class RawGaussianBlurEffect
    {
        private static readonly Guid IID_IUnknown = new("00000000-0000-0000-C000-000000000046");
        private static readonly Guid IID_IInspectable = new("AF86E2E0-B12D-4C6A-9C5A-D7AA65101E90");
        private static readonly Guid IID_IAgileObject = new("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90");
        private static readonly Guid IID_IGraphicsEffectSource = new("2D8F9DDC-4339-4EB9-9216-F9DEB75658A2");
        private static readonly Guid IID_IGraphicsEffect = new("CB51C0CE-8FE6-4636-B202-861FAA07D8F3");
        private static readonly Guid IID_IGraphicsEffectD2D1Interop = new("2FC57384-A068-44D7-A331-30982FCF7177");
        private static readonly Guid IID_IPropertyValue = new("4BD682DD-7554-40E9-9A9B-82654EDE7E62");
        private static readonly Guid CLSID_GaussianBlur = new("1FEB6D69-2FE6-4AC9-8C58-1D7F93E7A6A5");

        [StructLayout(LayoutKind.Sequential)]
        private struct ComObject
        {
            public IntPtr VtblEffect;
            public IntPtr VtblInterop;
            public IntPtr GcHandle;
            public int RefCount;
        }

        private static readonly IntPtr* s_vtblEffect;
        private static readonly IntPtr* s_vtblInterop;

        static RawGaussianBlurEffect()
        {
            s_vtblEffect = (IntPtr*)Marshal.AllocHGlobal(IntPtr.Size * 8);
            s_vtblEffect[0] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, Guid*, IntPtr*, int>)&Effect_QI;
            s_vtblEffect[1] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint>)&Effect_AddRef;
            s_vtblEffect[2] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint>)&Effect_Release;
            s_vtblEffect[3] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint*, IntPtr*, int>)&Effect_GetIids;
            s_vtblEffect[4] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, IntPtr*, int>)&Effect_GetRuntimeClassName;
            s_vtblEffect[5] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, int*, int>)&Effect_GetTrustLevel;
            s_vtblEffect[6] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, IntPtr*, int>)&Effect_GetName;
            s_vtblEffect[7] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, IntPtr, int>)&Effect_PutName;

            s_vtblInterop = (IntPtr*)Marshal.AllocHGlobal(IntPtr.Size * 9);
            s_vtblInterop[0] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, Guid*, IntPtr*, int>)&Interop_QI;
            s_vtblInterop[1] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint>)&Interop_AddRef;
            s_vtblInterop[2] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint>)&Interop_Release;
            s_vtblInterop[3] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, Guid*, int>)&Interop_GetEffectId;
            s_vtblInterop[4] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, char*, uint*, uint*, int>)&Interop_GetNamedPropertyMapping;
            s_vtblInterop[5] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint*, int>)&Interop_GetPropertyCount;
            s_vtblInterop[6] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr*, int>)&Interop_GetProperty;
            s_vtblInterop[7] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr*, int>)&Interop_GetSource;
            s_vtblInterop[8] = (IntPtr)(delegate* unmanaged[Stdcall]<IntPtr, uint*, int>)&Interop_GetSourceCount;
        }

        private readonly ComObject* _obj;
        private string _name = "Blur";
        private readonly float _blurAmount;
        private readonly IGraphicsEffectSource _source;

        public RawGaussianBlurEffect(float blurAmount, IGraphicsEffectSource source)
        {
            _blurAmount = blurAmount;
            _source = source;
            _obj = (ComObject*)Marshal.AllocHGlobal(Marshal.SizeOf<ComObject>());
            _obj->VtblEffect = (IntPtr)s_vtblEffect;
            _obj->VtblInterop = (IntPtr)s_vtblInterop;
            _obj->GcHandle = GCHandle.ToIntPtr(GCHandle.Alloc(this));
            _obj->RefCount = 1;
        }

        public IntPtr GetGraphicsEffectPtr() => (IntPtr)_obj;

        private static RawGaussianBlurEffect FromEffect(IntPtr p) =>
            (RawGaussianBlurEffect)GCHandle.FromIntPtr(((ComObject*)p)->GcHandle).Target!;
        private static ComObject* ObjFromInterop(IntPtr p) => (ComObject*)((byte*)p - IntPtr.Size);
        private static RawGaussianBlurEffect FromInterop(IntPtr p) =>
            (RawGaussianBlurEffect)GCHandle.FromIntPtr(ObjFromInterop(p)->GcHandle).Target!;

        private static int QueryCommon(ComObject* obj, Guid* riid, IntPtr* ppv)
        {
            Guid g = *riid;
            if (g == IID_IUnknown || g == IID_IInspectable || g == IID_IGraphicsEffect || g == IID_IGraphicsEffectSource || g == IID_IAgileObject)
            {
                Interlocked.Increment(ref obj->RefCount);
                *ppv = (IntPtr)obj;
                return 0;
            }
            if (g == IID_IGraphicsEffectD2D1Interop)
            {
                Interlocked.Increment(ref obj->RefCount);
                *ppv = (IntPtr)(&obj->VtblInterop);
                return 0;
            }
            *ppv = IntPtr.Zero;
            return unchecked((int)0x80004002);
        }

        private static uint ReleaseCommon(ComObject* obj)
        {
            int r = Interlocked.Decrement(ref obj->RefCount);
            if (r == 0)
            {
                GCHandle.FromIntPtr(obj->GcHandle).Free();
                Marshal.FreeHGlobal((IntPtr)obj);
            }
            return (uint)r;
        }

        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_QI(IntPtr self, Guid* riid, IntPtr* ppv) => QueryCommon((ComObject*)self, riid, ppv);
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static uint Effect_AddRef(IntPtr self) => (uint)Interlocked.Increment(ref ((ComObject*)self)->RefCount);
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static uint Effect_Release(IntPtr self) => ReleaseCommon((ComObject*)self);
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_GetIids(IntPtr self, uint* count, IntPtr* iids) { *count = 0; *iids = IntPtr.Zero; return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_GetRuntimeClassName(IntPtr self, IntPtr* name) { *name = MarshalString.FromManaged("MacWannaBe.GaussianBlurEffect"); return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_GetTrustLevel(IntPtr self, int* level) { *level = 0; return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_GetName(IntPtr self, IntPtr* name) { *name = MarshalString.FromManaged(FromEffect(self)._name); return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Effect_PutName(IntPtr self, IntPtr name) { FromEffect(self)._name = MarshalString.FromAbi(name); return 0; }

        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_QI(IntPtr self, Guid* riid, IntPtr* ppv) => QueryCommon(ObjFromInterop(self), riid, ppv);
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static uint Interop_AddRef(IntPtr self) => (uint)Interlocked.Increment(ref ObjFromInterop(self)->RefCount);
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static uint Interop_Release(IntPtr self) => ReleaseCommon(ObjFromInterop(self));
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetEffectId(IntPtr self, Guid* id) { *id = CLSID_GaussianBlur; return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetNamedPropertyMapping(IntPtr self, char* namePtr, uint* index, uint* mapping)
        {
            string name = Marshal.PtrToStringUni((IntPtr)namePtr) ?? string.Empty;
            if (name == "BlurAmount") { *index = 0; *mapping = 1; return 0; }
            return unchecked((int)0x80070057);
        }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetPropertyCount(IntPtr self, uint* count) { *count = 3; return 0; }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetProperty(IntPtr self, uint index, IntPtr* value)
        {
            try
            {
                var me = FromInterop(self);
                object pv = index switch
                {
                    0 => PropertyValue.CreateSingle(me._blurAmount),
                    1 => PropertyValue.CreateUInt32(0), // Optimization: Speed (lowest GPU cost on iGPU!)
                    2 => PropertyValue.CreateUInt32(1), // BorderMode: Hard
                    _ => throw new ArgumentOutOfRangeException(nameof(index))
                };
                IntPtr insp = MarshalInspectable<object>.FromManaged(pv);
                int hr = Marshal.QueryInterface(insp, in IID_IPropertyValue, out IntPtr pvPtr);
                Marshal.Release(insp);
                *value = pvPtr;
                return hr;
            }
            catch
            {
                *value = IntPtr.Zero;
                return unchecked((int)0x80004005);
            }
        }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetSource(IntPtr self, uint index, IntPtr* source)
        {
            *source = MarshalInterface<IGraphicsEffectSource>.FromManaged(FromInterop(self)._source);
            return 0;
        }
        [UnmanagedCallersOnly(CallConvs = new[] { typeof(CallConvStdcall) })]
        private static int Interop_GetSourceCount(IntPtr self, uint* count) { *count = 1; return 0; }
    }
}
