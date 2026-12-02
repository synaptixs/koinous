from billing import persist

def test_record():
    assert persist("x", "p") == "x"
