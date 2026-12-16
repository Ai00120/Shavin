namespace ShavinCalendar.Core;

/// <summary>
/// Win32 <c>MOD_*</c> flags. The numeric values are the ones
/// <c>RegisterHotKey</c> expects, so the host can pass them through unchanged.
/// </summary>
[Flags]
public enum HotkeyModifiers
{
    None = 0,
    Alt = 0x0001,
    Control = 0x0002,
    Shift = 0x0004,
    Win = 0x0008
}

public enum HotkeyParseError
{
    None = 0,
    Empty,
    TooLong,
    Malformed,
    DuplicateModifier,
    MultipleKeys,
    MissingKey,
    UnknownKey,
    MissingModifier
}

/// <summary>
/// A validated global shortcut: one key plus at least one of Control, Alt or
/// Windows. Shift alone is rejected because it is ordinary typing, and a
/// shortcut without a modifier would swallow a plain keystroke system-wide.
/// The text form is canonical ("Ctrl+Alt+S") so a stored preference and a log
/// line always read the same.
/// </summary>
public readonly record struct HotkeyGesture(HotkeyModifiers Modifiers, int VirtualKey, string KeyName)
{
    /// <summary>Documented default. The UI mirrors this string in <c>hotkey.js</c>.</summary>
    public const string DefaultText = "Ctrl+Alt+S";
    public const int MaxTextLength = 32;

    /// <summary>Named (non letter/digit) keys, keyed by their canonical name.</summary>
    public static readonly IReadOnlyDictionary<string, int> NamedKeys = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
    {
        ["Space"] = 0x20,
        ["Enter"] = 0x0D,
        ["Escape"] = 0x1B,
        ["Tab"] = 0x09,
        ["Backspace"] = 0x08,
        ["Insert"] = 0x2D,
        ["Delete"] = 0x2E,
        ["Home"] = 0x24,
        ["End"] = 0x23,
        ["PageUp"] = 0x21,
        ["PageDown"] = 0x22,
        ["Up"] = 0x26,
        ["Down"] = 0x28,
        ["Left"] = 0x25,
        ["Right"] = 0x27
    };

    public static HotkeyGesture Default { get; } = Parse(DefaultText);

    public bool IsValid => VirtualKey > 0 && (Modifiers & (HotkeyModifiers.Control | HotkeyModifiers.Alt | HotkeyModifiers.Win)) != 0;

    public static HotkeyGesture Parse(string text)
    {
        if (!TryParse(text, out var gesture, out var error))
            throw new FormatException($"Invalid hotkey gesture ({error}): {text}");
        return gesture;
    }

    public static bool TryParse(string? text, out HotkeyGesture gesture, out HotkeyParseError error)
    {
        gesture = default;
        error = HotkeyParseError.None;

        var value = (text ?? string.Empty).Trim();
        if (value.Length == 0)
        {
            error = HotkeyParseError.Empty;
            return false;
        }
        if (value.Length > MaxTextLength)
        {
            error = HotkeyParseError.TooLong;
            return false;
        }

        var parts = value.Split('+');
        if (parts.Length < 2)
        {
            error = HotkeyParseError.Malformed;
            return false;
        }

        var modifiers = HotkeyModifiers.None;
        string? keyToken = null;
        foreach (var part in parts)
        {
            var token = part.Trim();
            if (token.Length == 0)
            {
                error = HotkeyParseError.Malformed;
                return false;
            }
            if (TryParseModifier(token, out var modifier))
            {
                if ((modifiers & modifier) != 0)
                {
                    error = HotkeyParseError.DuplicateModifier;
                    return false;
                }
                modifiers |= modifier;
                continue;
            }
            if (keyToken is not null)
            {
                error = HotkeyParseError.MultipleKeys;
                return false;
            }
            keyToken = token;
        }

        if (keyToken is null)
        {
            error = HotkeyParseError.MissingKey;
            return false;
        }
        if (!TryParseKey(keyToken, out var virtualKey, out var keyName))
        {
            error = HotkeyParseError.UnknownKey;
            return false;
        }
        if ((modifiers & (HotkeyModifiers.Control | HotkeyModifiers.Alt | HotkeyModifiers.Win)) == 0)
        {
            error = HotkeyParseError.MissingModifier;
            return false;
        }

        gesture = new HotkeyGesture(modifiers, virtualKey, keyName);
        return true;
    }

    public static string Format(HotkeyGesture gesture)
    {
        var parts = new List<string>(5);
        if (gesture.Modifiers.HasFlag(HotkeyModifiers.Control)) parts.Add("Ctrl");
        if (gesture.Modifiers.HasFlag(HotkeyModifiers.Alt)) parts.Add("Alt");
        if (gesture.Modifiers.HasFlag(HotkeyModifiers.Shift)) parts.Add("Shift");
        if (gesture.Modifiers.HasFlag(HotkeyModifiers.Win)) parts.Add("Win");
        parts.Add(gesture.KeyName);
        return string.Join('+', parts);
    }

    public override string ToString() => Format(this);

    private static bool TryParseModifier(string token, out HotkeyModifiers modifier)
    {
        switch (token.ToLowerInvariant())
        {
            case "ctrl":
            case "control":
                modifier = HotkeyModifiers.Control;
                return true;
            case "alt":
                modifier = HotkeyModifiers.Alt;
                return true;
            case "shift":
                modifier = HotkeyModifiers.Shift;
                return true;
            case "win":
            case "windows":
            case "meta":
                modifier = HotkeyModifiers.Win;
                return true;
            default:
                modifier = HotkeyModifiers.None;
                return false;
        }
    }

    private static bool TryParseKey(string token, out int virtualKey, out string keyName)
    {
        virtualKey = 0;
        keyName = string.Empty;

        if (token.Length == 1)
        {
            var upper = char.ToUpperInvariant(token[0]);
            if (upper is >= 'A' and <= 'Z')
            {
                virtualKey = upper;
                keyName = upper.ToString();
                return true;
            }
            if (upper is >= '0' and <= '9')
            {
                virtualKey = upper;
                keyName = upper.ToString();
                return true;
            }
            return false;
        }

        var normalized = token.ToUpperInvariant();
        if (normalized.Length is 2 or 3 && normalized[0] == 'F' &&
            int.TryParse(normalized.AsSpan(1), out var functionNumber) &&
            functionNumber is >= 1 and <= 24)
        {
            virtualKey = 0x70 + (functionNumber - 1);
            keyName = $"F{functionNumber}";
            return true;
        }

        foreach (var pair in NamedKeys)
        {
            if (!pair.Key.Equals(token, StringComparison.OrdinalIgnoreCase)) continue;
            virtualKey = pair.Value;
            keyName = pair.Key;
            return true;
        }
        return false;
    }
}
