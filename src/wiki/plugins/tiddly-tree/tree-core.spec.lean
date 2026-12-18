import «tree-core.types»

/-- An out-of-range `selectedPath[depth]!` reads as `""`, matching JS `undefined` being falsy. -/
@[grind =] theorem string_default_eq_empty : (default : String) = "" := rfl
