<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Scripts

Store maintained development, validation, migration, and maintenance scripts here.
Document each script's purpose, invocation, dependencies, inputs, outputs, and
side effects in its header or an accompanying guide.

Keep one-off experiments in `temp/`. Write disposable output there too, unless a
tool requires another location. Resolve paths explicitly so scripts do not depend
on an accidental working directory.
