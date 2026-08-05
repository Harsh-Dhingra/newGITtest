Red-Blue Nim -- Programming Assignment (Game Playing Problems)
=============================================================

Student
-------
Name   : Harsh Dhingra
UTA ID : <fill in your 10-digit UTA ID before submitting>


Programming language
--------------------
Python 3 (developed and tested with Python 3.11.15).
Any Python 3.6+ interpreter will work -- the program only uses the standard
library (the built-in "sys" module) and requires no installation of any
third-party packages.


How the code is structured
--------------------------
Everything lives in a single file: red_blue_nim.py

The important functions are:

  parse_args(argv)
        Manually parses the command line into a settings dictionary.  Manual
        parsing (instead of argparse) is used because the assignment reuses
        the "-h" flag to mean "human plays first" rather than "help".

  ordered_moves(red, blue, misere)
        Returns the list of legal moves in the required move-ordering order.
          standard : 2 red, 2 blue, 1 red, 1 blue
          misere   : the inverse of that (1 blue, 1 red, 2 blue, 2 red)

  apply_move(red, blue, move)
        Returns the (red, blue) pair that results from a move.

  terminal_value(red, blue, computer_turn, settings)
        The utility of a finished game, from the computer's point of view
        (positive = computer gains points, negative = computer loses points).
        Standard: the player to move at an empty pile loses.
        Misere  : the player to move at an empty pile wins.

  minimax(red, blue, computer_turn, alpha, beta, depth, settings)
        MinMax search with Alpha-Beta pruning.  The computer is the MAX player
        and the human is the MIN player.  "depth" is None for a full search
        (search to the end of the game) or an integer for the extra-credit
        depth-limited search, in which case evaluate(...) is used at the depth
        limit.

  evaluate(red, blue, computer_turn, settings)
        The heuristic evaluation function used by the depth-limited search
        (extra credit).  Its reasoning is described in eval_function.txt.

  get_human_move(...)     Prompts the human for a legal move.
  play(settings)          The main game loop that alternates turns.
  end_game(...)           Announces the winner and the final score.


How to run the code
-------------------
No compilation is needed.  From a terminal in the directory that contains
red_blue_nim.py, run:

    python3 red_blue_nim.py <num-red> <num-blue> [-r <value>] [-b <value>] [-m] [-h] [-d <depth>]

Arguments:
    <num-red>    (required) starting number of red marbles
    <num-blue>   (required) starting number of blue marbles
    -r <value>   value of a red  marble  (default 2)
    -b <value>   value of a blue marble  (default 3)
    -m           misere version          (standard if this flag is omitted)
    -h           human plays first       (computer plays first if omitted)
    -d <depth>   depth limit for the search (extra credit).  If omitted, the
                 search runs to the end of the game (unlimited depth).

Examples:
    python3 red_blue_nim.py 3 2
        Standard game, default marble values, computer plays first.

    python3 red_blue_nim.py 5 4 -m -h
        Misere game, human plays first.

    python3 red_blue_nim.py 10 10 -r 3 -b 4 -d 6
        Standard game, red marbles worth 3 and blue worth 4, computer uses a
        depth-limited search of depth 6 (extra credit).

On the human's turn you are shown the legal moves and prompted to type a color
and a count, for example:  red 2   or   blue 1

(If you would prefer to run it as ./red_blue_nim.py, first make it executable
with "chmod +x red_blue_nim.py"; the file already has a #!/usr/bin/env python3
shebang line.)


ACS Omega
---------
The program is pure standard-library Python 3 and runs on the ACS Omega
servers with the same command, using the system python3 interpreter, e.g.:

    python3 red_blue_nim.py 3 2


Extra credit
------------
The depth-limited MinMax search (option -d) is implemented.  The reasoning
behind the evaluation function is described in the file eval_function.txt.
