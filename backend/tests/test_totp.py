from app.lib import totp

# RFC 6238 appendix B secret "12345678901234567890" (SHA-1), 6-digit tail of the 8-digit vectors.
SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"


def test_rfc6238_vectors():
    assert totp.code_at(SECRET, 59 // 30) == "287082"
    assert totp.code_at(SECRET, 1111111109 // 30) == "081804"
    assert totp.code_at(SECRET, 20000000000 // 30) == "353130"


def test_verify_window_and_replay():
    now = 1_700_000_000
    step = now // 30
    good = totp.code_at(SECRET, step)
    assert totp.verify(SECRET, good, None, now) == step
    assert totp.verify(SECRET, totp.code_at(SECRET, step - 1), None, now) == step - 1      # drift
    assert totp.verify(SECRET, totp.code_at(SECRET, step - 3), None, now) is None            # too old
    assert totp.verify(SECRET, good, step, now) is None                                      # replay
    assert totp.verify(SECRET, "12345", None, now) is None and totp.verify(SECRET, "abcdef", None, now) is None


def test_recovery_codes():
    codes = totp.new_recovery_codes()
    assert len(set(codes)) == 10 and all(len(c) == 11 and c[5] == "-" for c in codes)
    assert totp.hash_recovery(codes[0].upper()) == totp.hash_recovery(codes[0].replace("-", " "))
    assert totp.hash_recovery(codes[0]) != totp.hash_recovery(codes[1])


def test_uri():
    u = totp.otpauth_uri("ABC", "a@b.com")
    assert u.startswith("otpauth://totp/IGI:a%40b.com?secret=ABC") and "period=30" in u
