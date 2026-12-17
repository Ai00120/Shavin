using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace ShavinCalendar.Core;

/// <summary>
/// The encrypted-backup container format (P8-05, ADR-015).  It is pure: no
/// file, no clock, no passphrase storage.  The key is derived from the
/// passphrase on every call and never written anywhere.
///
/// Layout v1 (all integers big-endian):
/// <code>
///  0..7   magic "SHVNBK01"
///  8      format version
///  9      KDF id       (1 = PBKDF2-HMAC-SHA256)
/// 10      cipher id    (2 = AES-256-GCM)
/// 11      flags        (0, reserved)
/// 12..15  iterations
/// 16..31  salt
/// 32..43  nonce
/// 44..59  key check
/// 60..63  plaintext length
/// 64..    ciphertext
/// end-16  GCM tag
/// </code>
/// Bytes 0..63 are the GCM associated data, so a header edit (iteration count,
/// salt, nonce, length) fails authentication instead of silently re-keying.
/// The key check is an HMAC over a public label, so a wrong passphrase can be
/// reported as such; it adds no guessing cost that the GCM tag does not
/// already impose on an offline attacker.
/// </summary>
public static class EncryptedBackupContainer
{
    /// <summary>
    /// Seals <paramref name="plaintext"/> with a key derived from
    /// <paramref name="passphrase"/>.  <paramref name="random"/> and
    /// <paramref name="iterations"/> exist for tests; production uses a fresh
    /// salt/nonce and the documented work factor.
    /// </summary>
    public static byte[] Seal(
        ReadOnlySpan<byte> plaintext,
        string passphrase,
        int iterations = BackupEncryptionPolicy.DefaultIterations,
        Func<int, byte[]>? random = null)
    {
        var problem = BackupEncryptionPolicy.PassphraseProblem(passphrase);
        if (problem is not null) throw new ArgumentException(problem, nameof(passphrase));
        if (plaintext.Length == 0) throw new ArgumentException("Plaintext is empty.", nameof(plaintext));
        if (plaintext.Length > BackupEncryptionPolicy.MaxPlaintextBytes)
            throw new ArgumentOutOfRangeException(nameof(plaintext));
        if (iterations is < BackupEncryptionPolicy.MinIterations or > BackupEncryptionPolicy.MaxIterations)
            throw new ArgumentOutOfRangeException(nameof(iterations));

        var fill = random ?? (length => RandomNumberGenerator.GetBytes(length));
        var salt = fill(BackupEncryptionPolicy.SaltBytes);
        var nonce = fill(BackupEncryptionPolicy.NonceBytes);
        if (salt.Length != BackupEncryptionPolicy.SaltBytes || nonce.Length != BackupEncryptionPolicy.NonceBytes)
            throw new ArgumentException("Random source returned the wrong length.", nameof(random));

        var header = new byte[BackupEncryptionPolicy.HeaderBytes];
        Encoding.ASCII.GetBytes(BackupEncryptionPolicy.Magic, header);
        header[8] = BackupEncryptionPolicy.FormatVersion;
        header[9] = BackupEncryptionPolicy.KdfPbkdf2Sha256;
        header[10] = BackupEncryptionPolicy.CipherAes256Gcm;
        header[11] = 0;
        BinaryPrimitives.WriteInt32BigEndian(header.AsSpan(12, 4), iterations);
        salt.CopyTo(header, 16);
        nonce.CopyTo(header, 32);
        BinaryPrimitives.WriteInt32BigEndian(header.AsSpan(60, 4), plaintext.Length);

        var key = DeriveKey(passphrase, salt, iterations);
        try
        {
            WriteKeyCheck(key, header.AsSpan(44, BackupEncryptionPolicy.KeyCheckBytes));

            var output = new byte[BackupEncryptionPolicy.HeaderBytes + plaintext.Length + BackupEncryptionPolicy.TagBytes];
            header.CopyTo(output, 0);
            var ciphertext = output.AsSpan(BackupEncryptionPolicy.HeaderBytes, plaintext.Length);
            var tag = output.AsSpan(BackupEncryptionPolicy.HeaderBytes + plaintext.Length, BackupEncryptionPolicy.TagBytes);
            using var aes = new AesGcm(key, BackupEncryptionPolicy.TagBytes);
            aes.Encrypt(nonce, plaintext, ciphertext, tag, header);
            return output;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    /// <summary>
    /// Opens a container.  A structural problem is reported before any key
    /// derivation; a well-formed container with a wrong passphrase or damaged
    /// bytes is reported without ever returning partial plaintext, because GCM
    /// authenticates the whole payload in one call.
    /// </summary>
    public static ContainerOpenResult Open(ReadOnlySpan<byte> container, string passphrase)
    {
        if (container.Length > BackupEncryptionPolicy.MaxContainerBytes)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.TooLarge);
        if (container.Length < BackupEncryptionPolicy.HeaderBytes + BackupEncryptionPolicy.TagBytes)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.Truncated);
        if (!container[..8].SequenceEqual(Encoding.ASCII.GetBytes(BackupEncryptionPolicy.Magic)))
            return ContainerOpenResult.Failure(BackupEncryptionErrors.DamagedContainer);
        if (container[8] != BackupEncryptionPolicy.FormatVersion)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.UnsupportedVersion);
        if (container[9] != BackupEncryptionPolicy.KdfPbkdf2Sha256)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.UnsupportedKdf);
        if (container[10] != BackupEncryptionPolicy.CipherAes256Gcm)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.UnsupportedCipher);

        var iterations = BinaryPrimitives.ReadInt32BigEndian(container.Slice(12, 4));
        if (iterations is < BackupEncryptionPolicy.MinIterations or > BackupEncryptionPolicy.MaxIterations)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.UnsupportedKdfParameters);

        var plaintextLength = BinaryPrimitives.ReadInt32BigEndian(container.Slice(60, 4));
        if (plaintextLength <= 0 || plaintextLength > BackupEncryptionPolicy.MaxPlaintextBytes)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.DamagedContainer);
        if (container.Length != BackupEncryptionPolicy.HeaderBytes + plaintextLength + BackupEncryptionPolicy.TagBytes)
            return ContainerOpenResult.Failure(BackupEncryptionErrors.Truncated);

        if (string.IsNullOrEmpty(passphrase))
            return ContainerOpenResult.Failure(BackupEncryptionErrors.PassphraseMissing);

        var header = container[..BackupEncryptionPolicy.HeaderBytes].ToArray();
        var salt = header.AsSpan(16, BackupEncryptionPolicy.SaltBytes).ToArray();
        var nonce = header.AsSpan(32, BackupEncryptionPolicy.NonceBytes).ToArray();
        var key = DeriveKey(passphrase, salt, iterations);
        try
        {
            var expectedCheck = header.AsSpan(44, BackupEncryptionPolicy.KeyCheckBytes);
            var actualCheck = new byte[BackupEncryptionPolicy.KeyCheckBytes];
            WriteKeyCheck(key, actualCheck);
            if (!CryptographicOperations.FixedTimeEquals(expectedCheck, actualCheck))
                return ContainerOpenResult.Failure(BackupEncryptionErrors.WrongPassphraseOrCorrupt);

            var plaintext = new byte[plaintextLength];
            try
            {
                using var aes = new AesGcm(key, BackupEncryptionPolicy.TagBytes);
                aes.Decrypt(
                    nonce,
                    container.Slice(BackupEncryptionPolicy.HeaderBytes, plaintextLength),
                    container.Slice(BackupEncryptionPolicy.HeaderBytes + plaintextLength, BackupEncryptionPolicy.TagBytes),
                    plaintext,
                    header);
                return ContainerOpenResult.Success(plaintext);
            }
            catch (CryptographicException)
            {
                CryptographicOperations.ZeroMemory(plaintext);
                return ContainerOpenResult.Failure(BackupEncryptionErrors.DamagedCiphertext);
            }
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    /// <summary>Reads the declared work factor without deriving a key; used by the inventory.</summary>
    public static int? ReadIterations(ReadOnlySpan<byte> container) =>
        container.Length >= BackupEncryptionPolicy.HeaderBytes &&
        container[..8].SequenceEqual(Encoding.ASCII.GetBytes(BackupEncryptionPolicy.Magic))
            ? BinaryPrimitives.ReadInt32BigEndian(container.Slice(12, 4))
            : null;

    private static byte[] DeriveKey(string passphrase, byte[] salt, int iterations)
    {
        var password = Encoding.UTF8.GetBytes(passphrase);
        try
        {
            return Rfc2898DeriveBytes.Pbkdf2(
                password, salt, iterations, HashAlgorithmName.SHA256, BackupEncryptionPolicy.KeyBytes);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(password);
        }
    }

    private static void WriteKeyCheck(byte[] key, Span<byte> destination)
    {
        var mac = HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(BackupEncryptionPolicy.KeyCheckLabel));
        try
        {
            mac.AsSpan(0, BackupEncryptionPolicy.KeyCheckBytes).CopyTo(destination);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(mac);
        }
    }
}

/// <summary>Outcome of <see cref="EncryptedBackupContainer.Open"/>.</summary>
public sealed class ContainerOpenResult
{
    private ContainerOpenResult(bool ok, string? error, byte[]? plaintext)
    {
        Ok = ok;
        Error = error;
        Plaintext = plaintext;
    }

    public bool Ok { get; }
    public string? Error { get; }
    public byte[]? Plaintext { get; }

    public static ContainerOpenResult Success(byte[] plaintext) => new(true, null, plaintext);
    public static ContainerOpenResult Failure(string error) => new(false, error, null);
}
