// Made By Harsh Khatri (Harsh02709)
#pragma once

// One caller at a time per instance. Copy input before calling, consume output
// before the next call. Both buffers hold one block plus its representation tag.
extern "C" {
unsigned char* input_buffer();
unsigned char* output_buffer();

// Return the number of bytes written, or zero on failure. Blocks are nonempty.
// effort: Fast (0), Balanced (1), Maximum (2), Ultra (3), Automatic (4).
unsigned encode(unsigned n, unsigned effort);
unsigned decode(unsigned n, unsigned expected);
}
