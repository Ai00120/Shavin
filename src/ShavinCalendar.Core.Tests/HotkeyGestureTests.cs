using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class HotkeyGestureTests
{
    [Fact]
    public void The_documented_default_is_control_alt_s()
    {
        Assert.Equal("Ctrl+Alt+S", HotkeyGesture.DefaultText);
        Assert.Equal("Ctrl+Alt+S", HotkeyGesture.Default.ToString());
        Assert.Equal(0x53, HotkeyGesture.Default.VirtualKey);
        Assert.Equal(HotkeyModifiers.Control | HotkeyModifiers.Alt, HotkeyGesture.Default.Modifiers);
        Assert.True(HotkeyGesture.Default.IsValid);
    }

    [Theory]
    [InlineData("ctrl+alt+s", "Ctrl+Alt+S")]
    [InlineData("ALT+SHIFT+F2", "Alt+Shift+F2")]
    [InlineData("Shift+Alt+F2", "Alt+Shift+F2")]
    [InlineData("Windows+Space", "Win+Space")]
    [InlineData("Control+Shift+7", "Ctrl+Shift+7")]
    [InlineData("  Ctrl + Alt + Enter  ", "Ctrl+Alt+Enter")]
    [InlineData("Ctrl+Alt+PageDown", "Ctrl+Alt+PageDown")]
    public void Gestures_are_normalised_to_one_canonical_text(string input, string expected)
    {
        Assert.True(HotkeyGesture.TryParse(input, out var gesture, out var error), error.ToString());
        Assert.Equal(expected, HotkeyGesture.Format(gesture));
    }

    [Theory]
    [InlineData("", HotkeyParseError.Empty)]
    [InlineData("   ", HotkeyParseError.Empty)]
    [InlineData("S", HotkeyParseError.Malformed)]
    [InlineData("Ctrl+", HotkeyParseError.Malformed)]
    [InlineData("Ctrl++S", HotkeyParseError.Malformed)]
    [InlineData("Ctrl+Alt", HotkeyParseError.MissingKey)]
    [InlineData("Shift+S", HotkeyParseError.MissingModifier)]
    [InlineData("Ctrl+Alt+Ctrl+S", HotkeyParseError.DuplicateModifier)]
    [InlineData("Ctrl+S+D", HotkeyParseError.MultipleKeys)]
    [InlineData("Ctrl+Alt+SS", HotkeyParseError.UnknownKey)]
    [InlineData("Ctrl+Alt+F25", HotkeyParseError.UnknownKey)]
    [InlineData("Ctrl+Alt+ä", HotkeyParseError.UnknownKey)]
    public void Unusable_gestures_are_rejected_with_a_reason(string input, HotkeyParseError expected)
    {
        Assert.False(HotkeyGesture.TryParse(input, out _, out var error));
        Assert.Equal(expected, error);
    }

    [Fact]
    public void Overlong_text_is_rejected_before_parsing()
    {
        Assert.False(HotkeyGesture.TryParse("Ctrl+Alt+" + new string('A', HotkeyGesture.MaxTextLength), out _, out var error));
        Assert.Equal(HotkeyParseError.TooLong, error);
    }

    [Fact]
    public void Null_and_whitespace_are_treated_as_empty_not_as_a_crash()
    {
        Assert.False(HotkeyGesture.TryParse(null, out _, out var error));
        Assert.Equal(HotkeyParseError.Empty, error);
    }

    [Fact]
    public void Parse_throws_only_for_an_invalid_gesture()
    {
        Assert.Throws<FormatException>(() => HotkeyGesture.Parse("Shift+S"));
        Assert.Equal("Ctrl+Alt+S", HotkeyGesture.Parse("ctrl+alt+s").ToString());
    }

    [Fact]
    public void Modifier_flags_match_the_win32_values()
    {
        Assert.Equal(0x0001, (int)HotkeyModifiers.Alt);
        Assert.Equal(0x0002, (int)HotkeyModifiers.Control);
        Assert.Equal(0x0004, (int)HotkeyModifiers.Shift);
        Assert.Equal(0x0008, (int)HotkeyModifiers.Win);
    }

    [Fact]
    public void Every_named_key_round_trips_through_the_text_form()
    {
        foreach (var name in HotkeyGesture.NamedKeys.Keys)
        {
            Assert.True(HotkeyGesture.TryParse($"Ctrl+{name}", out var gesture, out var error), $"{name}: {error}");
            Assert.Equal($"Ctrl+{name}", gesture.ToString());
        }
    }

    [Fact]
    public void Function_keys_are_mapped_to_their_virtual_key_range()
    {
        Assert.True(HotkeyGesture.TryParse("Ctrl+F1", out var first, out _));
        Assert.Equal(0x70, first.VirtualKey);
        Assert.True(HotkeyGesture.TryParse("Ctrl+F24", out var last, out _));
        Assert.Equal(0x87, last.VirtualKey);
    }
}
